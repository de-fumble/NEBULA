import test from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";
import { fetchWithRetry } from "./net.mjs";
import { processCandidate, toWebp, runPool, storagePath } from "./pipeline.mjs";

const png = (w = 1000, h = 800) => sharp({ create: { width: w, height: h, channels: 3, background: "#336" } }).png().toBuffer();
const headers = { get: () => null };
const ok = (buf) => ({ ok: true, status: 200, headers, arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length) });

function memoryStore() {
  const objects = new Map();
  const rows = [];
  return {
    objects, rows, failInsert: false,
    upload: async (p, d) => { if (objects.has(p)) return false; objects.set(p, d); return true; },
    publicUrl: (p) => `https://s/${p}`,
    insertImage: async function (r) { if (this.failInsert) throw new Error("insert failed"); rows.push(r); },
    remove: async (p) => objects.delete(p)
  };
}
const candidate = (id = "1") => ({ colourSlug: "blue", imageType: "back", sourceName: "Commons", sourceId: id, sourceUrl: "https://c", downloadUrl: "https://d/" + id,
  licenseName: "CC0", reviewStatus: "pending", metadata: {} });
const ctx = (store, seen, fetchImpl, c = candidate()) => ({ model: { model_slug: "iphone-15" }, variant: { id: "v" }, candidate: c, store, seen, userAgent: "t", fetchImpl, dryRun: false, log: async (s) => s });
const fresh = () => ({ bySource: new Set(), byHash: new Set() });

test("webp output is valid, capped, and not enlarged", async () => {
  const big = await toWebp(await png(3000, 2000));
  assert.equal(big.width, 1600);
  assert.equal((await sharp(big.data).metadata()).format, "webp");
  assert.equal((await toWebp(await png(1000, 800))).width, 1000);
  await assert.rejects(toWebp(Buffer.from("<html>not an image</html>")));
  await assert.rejects(toWebp(await png(300, 300)), /too small/);
});
test("adds once; a re-run downloads nothing and adds nothing", async () => {
  const store = memoryStore(); const seen = fresh(); const img = await png(); let downloads = 0;
  const fetchImpl = async () => { downloads++; return ok(img); };
  assert.equal(await processCandidate(ctx(store, seen, fetchImpl)), "added");
  assert.equal(await processCandidate(ctx(store, seen, fetchImpl)), "exists");
  assert.equal(downloads, 1);
  assert.equal(store.rows.length, 1);
  assert.match(store.rows[0].storage_path, /^iphone-15\/blue\/back-[0-9a-f]{10}\.webp$/);
  assert.equal(store.rows[0].review_status, "pending");
});
test("the same picture from another listing is not stored twice", async () => {
  const store = memoryStore(); const seen = fresh(); const img = await png();
  await processCandidate(ctx(store, seen, async () => ok(img), candidate("1")));
  assert.equal(await processCandidate(ctx(store, seen, async () => ok(img), candidate("2"))), "duplicate");
  assert.equal(store.rows.length, 1);
});
test("resumes after a crash between upload and record", async () => {
  const store = memoryStore(); const img = await png();
  const { hash } = await import("./pipeline.mjs");
  store.objects.set(storagePath("iphone-15", candidate(), hash(img)), Buffer.from("earlier"));
  assert.equal(await processCandidate(ctx(store, fresh(), async () => ok(img))), "added");
  assert.equal(store.rows.length, 1);
  assert.equal(store.objects.size, 1);
  assert.equal(store.objects.values().next().value.toString(), "earlier", "valid assets aren't overwritten");
});
test("a failed record removes the file it just uploaded", async () => {
  const store = memoryStore(); store.failInsert = true; const img = await png();
  await assert.rejects(processCandidate(ctx(store, fresh(), async () => ok(img))));
  assert.equal(store.objects.size, 0);
});
test("dry run touches nothing", async () => {
  const store = memoryStore(); let downloads = 0;
  assert.equal(await processCandidate({ ...ctx(store, fresh(), async () => { downloads++; }), dryRun: true }), "would-add");
  assert.equal(downloads, 0);
  assert.equal(store.objects.size, 0);
});
test("retries rate limits and server errors, not missing files", async () => {
  let n = 0;
  const flaky = async () => (++n < 3 ? { ok: false, status: n === 1 ? 429 : 503, headers } : ok(Buffer.from("x")));
  assert.equal((await fetchWithRetry("u", {}, { fetchImpl: flaky, baseDelayMs: 1 })).status, 200);
  assert.equal(n, 3);
  let m = 0;
  await assert.rejects(fetchWithRetry("u", {}, { fetchImpl: async () => { m++; return { ok: false, status: 404, headers }; }, baseDelayMs: 1 }), /404/);
  assert.equal(m, 1);
  let k = 0;
  await assert.rejects(fetchWithRetry("u", {}, { retries: 2, fetchImpl: async () => { k++; throw new Error("network"); }, baseDelayMs: 1 }), /network/);
  assert.equal(k, 3);
});
test("one failure doesn't stop the rest of the batch", async () => {
  const done = [];
  await runPool([1, 2, 3, 4], 2, async (i) => { try { if (i === 2) throw new Error("x"); done.push(i); } catch {} });
  assert.deepEqual(done.sort(), [1, 3, 4]);
});
