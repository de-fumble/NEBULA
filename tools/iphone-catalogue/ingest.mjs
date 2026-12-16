#!/usr/bin/env node
// Fills Nebula's iPhone image catalogue. See README.md. Safe to re-run at any time.
import { readFile, mkdir, appendFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { commonsCandidates, manualCandidates } from "./lib/sources.mjs";
import { processCandidate, runPool } from "./lib/pipeline.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const { values: args } = parseArgs({
  options: {
    "dry-run": { type: "boolean", default: false },
    source: { type: "string", default: "commons" }, // commons or manual
    models: { type: "string" },                     // comma-separated slugs
    concurrency: { type: "string", default: "2" },
    imports: { type: "string", default: path.join(here, "imports") }
  }
});
const dryRun = args["dry-run"];
if (!["commons", "manual"].includes(args.source)) throw new Error("--source must be commons or manual");

const contact = process.env.INGEST_CONTACT;
if (args.source === "commons" && !contact) throw new Error("Set INGEST_CONTACT: Wikimedia asks automated tools to say how to reach their owner.");
const userAgent = `NebulaIphoneCatalogue/1.0 (${contact ?? "manual import"})`;

const catalogue = JSON.parse(await readFile(path.join(here, "catalogue.json"), "utf8"));
const wanted = args.models?.split(",").map((s) => s.trim());
const models = catalogue.models.filter((m) => !wanted || wanted.includes(m.model_slug));
if (wanted && models.length !== wanted.length) throw new Error("--models has a slug that isn't in catalogue.json");
const allNames = catalogue.models.map((m) => m.model_name);

await mkdir(path.join(here, "logs"), { recursive: true });
const logFile = path.join(here, "logs", `ingest-${new Date().toISOString().replace(/[:.]/g, "-")}.jsonl`);
const counts = {};
const skipReasons = {};
const log = async (status, where, detail) => {
  counts[status] = (counts[status] ?? 0) + 1;
  await appendFile(logFile, `${JSON.stringify({ at: new Date().toISOString(), status, where, detail })}\n`);
  if (status === "failed" || status === "added" || status === "would-add") console.log(`${status.padEnd(9)} ${where}  ${detail ?? ""}`);
};

let store = null;
let variants = new Map();
let seen = { bySource: new Set(), byHash: new Set() };
if (!dryRun) {
  const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY } = process.env;
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) throw new Error("Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY, or use --dry-run.");
  const { supabaseStore } = await import("./lib/store.mjs");
  store = supabaseStore(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
  variants = await store.syncCatalogue(catalogue.models);
  seen = await store.seen();
}

const coverage = {};
for (const model of models) {
  const candidates = [];
  const onSkip = (title, reason) => {
    skipReasons[reason.split(":")[0]] = (skipReasons[reason.split(":")[0]] ?? 0) + 1;
    appendFile(logFile, `${JSON.stringify({ at: new Date().toISOString(), status: "skipped", where: model.model_slug, title, reason })}\n`);
  };
  try {
    const source = args.source === "commons"
      ? commonsCandidates(model, allNames, { userAgent, onSkip })
      : manualCandidates(model, args.imports, { onSkip });
    for await (const candidate of source) candidates.push(candidate);
  } catch (error) {
    await log("failed", model.model_slug, `listing images: ${error.message}`);
    continue;
  }
  for (const c of candidates) (coverage[`${model.model_slug}/${c.colourSlug}`] ??= []).push(c.imageType);
  await runPool(candidates, Number(args.concurrency), async (candidate) => {
    const where = `${model.model_slug}/${candidate.colourSlug}`;
    const variant = variants.get(where) ?? (dryRun ? { id: "dry-run" } : null);
    try {
      if (!variant) throw new Error("no such colour in the database");
      await processCandidate({ model, variant, candidate, store, seen, userAgent, dryRun, log });
    } catch (error) {
      await log("failed", where, `${candidate.sourceId}: ${error.message}`); // the next run retries it
    }
  });
}

const allColours = models.flatMap((m) => m.colours.map((c) => `${m.model_slug}/${c.colour_slug}`));
const missing = allColours.filter((k) => !coverage[k]);
console.log("\nSummary:", counts);
console.log("Refused:", skipReasons);
console.log(`Colours with at least one usable image from this source: ${allColours.length - missing.length} of ${allColours.length}`);
console.log(`Log: ${logFile}`);
