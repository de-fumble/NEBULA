import { createClient } from "@supabase/supabase-js";

const BUCKET = "iphone-assets";

async function must(promise) {
  const { data, error } = await promise;
  if (error) throw new Error(error.message);
  return data;
}

export function supabaseStore(url, serviceKey) {
  const db = createClient(url, serviceKey, { auth: { persistSession: false } });
  return {
    async syncCatalogue(models) {
      const rows = models.map((m, i) => ({
        model_name: m.model_name, model_slug: m.model_slug, generation: m.generation,
        release_year: m.release_year, model_numbers: m.model_numbers, sort_order: (i + 1) * 10
      }));
      const saved = await must(db.from("iphone_models").upsert(rows, { onConflict: "model_slug" }).select("id, model_slug"));
      const idOf = Object.fromEntries(saved.map((m) => [m.model_slug, m.id]));
      const colours = models.flatMap((m) => m.colours.map((c, k) => ({
        model_id: idOf[m.model_slug], colour_name: c.colour_name, colour_slug: c.colour_slug, sort_order: (k + 1) * 10
      })));
      await must(db.from("iphone_variants").upsert(colours, { onConflict: "model_id,colour_slug" }));
      const variants = await must(db.from("iphone_variants").select("id, model_id, colour_slug").limit(5000));
      const map = new Map();
      for (const v of variants) {
        const slug = saved.find((m) => m.id === v.model_id)?.model_slug;
        if (slug) map.set(`${slug}/${v.colour_slug}`, v);
      }
      return map;
    },
    // Everything already ingested, including rejected images, so they aren't fetched again.
    async seen() {
      const bySource = new Set();
      const byHash = new Set();
      const size = 1000;
      for (let from = 0; ; from += size) {
        const page = await must(db.from("iphone_variant_images").select("source_name, source_id, sha256").order("id").range(from, from + size - 1));
        for (const r of page) {
          bySource.add(`${r.source_name}|${r.source_id}`);
          byHash.add(r.sha256);
        }
        if (page.length < size) break;
      }
      return { bySource, byHash };
    },
    async upload(path, data) {
      const { error } = await db.storage.from(BUCKET).upload(path, data, {
        contentType: "image/webp", cacheControl: "31536000", upsert: false
      });
      if (!error) return true;
      if (/exists|duplicate/i.test(error.message) || error.statusCode === "409") return false;
      throw new Error(error.message);
    },
    publicUrl: (path) => db.storage.from(BUCKET).getPublicUrl(path).data.publicUrl,
    insertImage: (row) => must(db.from("iphone_variant_images").insert(row)),
    remove: (path) => must(db.storage.from(BUCKET).remove([path]))
  };
}
