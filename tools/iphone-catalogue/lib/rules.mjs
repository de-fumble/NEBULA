// Decides what may enter the catalogue. No network or storage here, so it can be tested directly.

const stripHtml = (s) => String(s ?? "").replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
export { stripHtml };

// Licences that allow commercial use and modification. Anything else is refused.
export function assessLicense(meta) {
  const code = String(meta.License?.value ?? "").toLowerCase();
  const name = stripHtml(meta.LicenseShortName?.value);
  const url = meta.LicenseUrl?.value;
  if (String(meta.NonFree?.value ?? "").toLowerCase() === "true") return { ok: false, reason: "marked non-free" };
  if (/(^|-)(nc|nd)(-|$)/.test(code) || /\b(nc|nd)\b/i.test(name)) return { ok: false, reason: `licence forbids commercial use or changes: ${name || code}` };
  const open = /^cc0/.test(code) || /^pd/.test(code) || /^cc-by(-sa)?-[\d.]+/.test(code);
  if (!open) return { ok: false, reason: `licence not on the allowed list: ${name || code || "none"}` };
  const required = String(meta.AttributionRequired?.value ?? "").toLowerCase() === "true" || /^cc-by/.test(code);
  const author = stripHtml(meta.Artist?.value);
  if (required && !author) return { ok: false, reason: "licence requires a credit but no author is given" };
  return { ok: true, name: name || code, url: /^https:/.test(url ?? "") ? url : null, code, author: author || null, required };
}

const NOT_A_PRODUCT_PHOTO = /screen ?shot|lock ?screen|home ?screen|about iphone|\bios ?\d|logic board|\bmlb\b|motherboard|tear ?down|disassembl|x-?ray|broken|cracked|repair|\bcases?\b|\bcover\b|\bbox\b|\bstore\b|launch|keynote|wordmark|\blogo\b|taken with|taken on|shot on|sample|wallpaper|charging|magsafe|\bbattery\b|cell-broadcast|speed ?test|\bvs\.?\b|comparison|\bwith iphone\b/i;

const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Every model name found in the text, longest first so "iPhone 15 Pro Max" isn't read as "iPhone 15".
export function mentionedModels(text, allModelNames) {
  let rest = text.toLowerCase();
  const found = [];
  for (const name of [...allModelNames].sort((a, b) => b.length - a.length)) {
    const re = new RegExp(`(^|[^a-z0-9])${escape(name.toLowerCase())}(?![a-z0-9])`, "g");
    if (re.test(rest)) {
      found.push(name);
      rest = rest.replace(re, " ");
    }
  }
  return found;
}

function colourPattern(colourName) {
  if (colourName === "(PRODUCT)RED") return /\(?product\)?\s*red\b|(^|[^a-z])red\b/i;
  return new RegExp(`(^|[^a-z])${escape(colourName).replace(/\s+/g, "[\\s_-]+")}([^a-z]|$)`, "i");
}

// The colour named in the text, or null if none or more than one. A colour is never guessed.
export function matchColour(text, colours) {
  const hits = colours.filter((c) => colourPattern(c.colour_name).test(text));
  // "Black Titanium" also contains "Black": keep only the most specific names.
  const specific = hits.filter((c) => !hits.some((o) => o !== c && o.colour_name.toLowerCase().includes(c.colour_name.toLowerCase())));
  return specific.length === 1 ? specific[0] : null;
}

export function imageType(text) {
  if (/\b(back|rear)\b/i.test(text)) return "back";
  if (/\b(front|display)\b/i.test(text)) return "front";
  if (/\b(side|edge|profile)\b/i.test(text)) return "side";
  return "product";
}

// Applies every rule to one Commons file. Returns a candidate, or the reason it was refused.
export function assessCommonsFile(page, model, allModelNames) {
  const info = page.imageinfo?.[0];
  if (!info) return { skip: "no image information" };
  const meta = info.extmetadata ?? {};
  const title = page.title.replace(/^File:/, "").replace(/\.[a-z0-9]+$/i, "");
  const description = stripHtml(meta.ImageDescription?.value ?? meta.ObjectName?.value);
  const text = `${title} ${description}`;
  if (!/^image\/(jpeg|png|webp)$/.test(info.mime ?? "")) return { skip: `not a photo format: ${info.mime}` };
  if (NOT_A_PRODUCT_PHOTO.test(text)) return { skip: "not a product photo" };
  if (Math.max(info.width ?? 0, info.height ?? 0) < 800) return { skip: "too small" };
  const others = mentionedModels(text, allModelNames).filter((m) => m !== model.model_name);
  if (others.length) return { skip: `also mentions ${others.join(", ")}` };
  const colour = matchColour(text, model.colours);
  if (!colour) return { skip: "colour not stated, or ambiguous" };
  const license = assessLicense(meta);
  if (!license.ok) return { skip: license.reason };
  const credit = license.author ? `by ${license.author}, ` : "";
  return {
    candidate: {
      colourSlug: colour.colour_slug,
      imageType: imageType(text),
      sourceName: "Wikimedia Commons",
      sourceId: String(page.pageid),
      sourceUrl: info.descriptionurl,
      downloadUrl: info.thumburl ?? info.url,
      author: license.author,
      licenseName: license.name,
      licenseUrl: license.url,
      attributionRequired: license.required,
      attribution: `"${title}" ${credit}${license.name}, via Wikimedia Commons. Resized and converted to WebP.`,
      reviewStatus: "pending",
      metadata: { commons_title: page.title, commons_sha1: info.sha1, description: description.slice(0, 500) }
    }
  };
}
