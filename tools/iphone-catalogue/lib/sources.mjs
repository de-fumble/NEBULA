import { readdir, readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import path from "node:path";
import { assessCommonsFile } from "./rules.mjs";
import { fetchWithRetry } from "./net.mjs";

const API = "https://commons.wikimedia.org/w/api.php";

// Yields licensed candidates for one model from its Wikimedia Commons category, page by page.
export async function* commonsCandidates(model, allModelNames, { userAgent, onSkip = () => {}, fetchImpl } = {}) {
  let cont = {};
  do {
    const params = new URLSearchParams({
      action: "query", format: "json", formatversion: "2", maxlag: "5",
      generator: "categorymembers", gcmtitle: `Category:${model.model_name}`, gcmtype: "file", gcmlimit: "50",
      prop: "imageinfo", iiprop: "url|size|mime|sha1|extmetadata", iiurlwidth: "1600",
      iiextmetadatafilter: "License|LicenseShortName|LicenseUrl|Artist|AttributionRequired|ImageDescription|ObjectName|NonFree",
      ...cont
    });
    const res = await fetchWithRetry(`${API}?${params}`, { headers: { "User-Agent": userAgent } }, { fetchImpl });
    const data = await res.json();
    for (const page of data.query?.pages ?? []) {
      const { candidate, skip } = assessCommonsFile(page, model, allModelNames);
      if (candidate) yield candidate;
      else onSkip(page.title, skip);
    }
    cont = data.continue ?? null;
  } while (cont);
}

// Images you own or have written permission for: imports/{model-slug}/{colour-slug}/{image-type}.jpg
// imports/sources.json must say where they came from. Without it, nothing is imported.
export async function* manualCandidates(model, importsDir, { onSkip = () => {} } = {}) {
  const modelDir = path.join(importsDir, model.model_slug);
  let colours;
  try {
    colours = await readdir(modelDir, { withFileTypes: true });
  } catch {
    return;
  }
  const sources = JSON.parse(await readFile(path.join(importsDir, "sources.json"), "utf8"));
  for (const dir of colours.filter((d) => d.isDirectory())) {
    if (!model.colours.some((c) => c.colour_slug === dir.name)) {
      onSkip(`${model.model_slug}/${dir.name}`, "not one of this model's colours");
      continue;
    }
    for (const file of await readdir(path.join(modelDir, dir.name))) {
      if (!/\.(jpe?g|png|webp)$/i.test(file)) continue;
      const relative = `${model.model_slug}/${dir.name}/${file}`;
      const source = sources[relative] ?? sources[`${model.model_slug}/${dir.name}`] ?? sources[model.model_slug] ?? sources.default;
      if (!source?.source_name || !source?.license_name) {
        onSkip(relative, "sources.json doesn't say where this image came from");
        continue;
      }
      const localPath = path.join(modelDir, dir.name, file);
      const hash = createHash("sha256").update(await readFile(localPath)).digest("hex");
      yield {
        colourSlug: dir.name,
        imageType: file.replace(/\.[^.]+$/, "").toLowerCase().replace(/[^a-z0-9-]+/g, "-"),
        sourceName: source.source_name,
        sourceId: hash,
        sourceUrl: source.source_url ?? null,
        localPath,
        exactName: true,
        author: source.author ?? null,
        licenseName: source.license_name,
        licenseUrl: source.license_url ?? null,
        attributionRequired: Boolean(source.attribution),
        attribution: source.attribution ?? null,
        reviewStatus: "approved",
        metadata: { imported_from: relative }
      };
    }
  }
}
