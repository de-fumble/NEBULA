import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import sharp from "sharp";
import { fetchWithRetry } from "./net.mjs";

const MAX_DOWNLOAD = 40 * 1024 * 1024;
const MAX_EDGE = 1600;

// Confirms the bytes are a real image, then makes a clean WebP. Metadata is dropped;
// the source and licence are kept in the database instead.
export async function toWebp(input) {
  if (input.length > MAX_DOWNLOAD) throw new Error("image is over 40MB");
  const meta = await sharp(input, { failOn: "error" }).metadata();
  if (!["jpeg", "png", "webp"].includes(meta.format)) throw new Error(`unexpected format: ${meta.format}`);
  if (Math.max(meta.width, meta.height) < 600) throw new Error(`too small: ${meta.width}x${meta.height}`);
  const { data, info } = await sharp(input, { failOn: "error" })
    .rotate()
    .resize({ width: MAX_EDGE, height: MAX_EDGE, fit: "inside", withoutEnlargement: true })
    .webp({ quality: 84, effort: 5 })
    .toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height };
}

export const hash = (buffer) => createHash("sha256").update(buffer).digest("hex");

// Same input, same path, so a resumed run lands on the object an interrupted run uploaded.
export function storagePath(modelSlug, candidate, sha) {
  const name = candidate.exactName ? candidate.imageType : `${candidate.imageType}-${sha.slice(0, 10)}`;
  return `${modelSlug}/${candidate.colourSlug}/${name}.webp`;
}

export async function processCandidate({ model, variant, candidate, store, seen, userAgent, fetchImpl, dryRun, log }) {
  const key = `${candidate.sourceName}|${candidate.sourceId}`;
  const where = `${model.model_slug}/${candidate.colourSlug}`;
  if (seen.bySource.has(key)) return log("exists", where, candidate.sourceId);
  if (dryRun) return log("would-add", where, candidate.attribution ?? candidate.sourceId);

  let original;
  if (candidate.localPath) {
    original = await readFile(candidate.localPath);
  } else {
    const res = await fetchWithRetry(candidate.downloadUrl, { headers: { "User-Agent": userAgent } }, { fetchImpl });
    original = Buffer.from(await res.arrayBuffer());
  }
  const sha = hash(original);
  if (seen.byHash.has(sha)) return log("duplicate", where, candidate.sourceId);
  const webp = await toWebp(original);
  const path = storagePath(model.model_slug, candidate, sha);

  const uploaded = await store.upload(path, webp.data); // false: already there from an interrupted run
  const row = {
    variant_id: variant.id,
    image_type: candidate.imageType,
    storage_path: path,
    public_image_url: store.publicUrl(path),
    width: webp.width,
    height: webp.height,
    bytes: webp.data.length,
    sha256: sha,
    source_name: candidate.sourceName,
    source_id: candidate.sourceId,
    source_url: candidate.sourceUrl,
    author: candidate.author,
    license_name: candidate.licenseName,
    license_url: candidate.licenseUrl,
    attribution: candidate.attribution,
    attribution_required: candidate.attributionRequired,
    review_status: candidate.reviewStatus,
    image_metadata: candidate.metadata
  };
  try {
    await store.insertImage(row);
  } catch (error) {
    // Don't leave a file behind that no record points to, unless an earlier run owned it.
    if (uploaded) await store.remove(path).catch(() => {});
    throw error;
  }
  seen.bySource.add(key);
  seen.byHash.add(sha);
  return log("added", where, path);
}

// Runs tasks with a fixed number of workers, so one failure never stops the batch.
export async function runPool(items, size, worker) {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => {
    while (next < items.length) {
      const item = items[next++];
      await worker(item);
    }
  }));
}
