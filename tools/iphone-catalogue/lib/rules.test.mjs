import test from "node:test";
import assert from "node:assert/strict";
import { assessLicense, matchColour, mentionedModels, imageType, assessCommonsFile } from "./rules.mjs";

const names = ["iPhone 15", "iPhone 15 Plus", "iPhone 15 Pro", "iPhone 15 Pro Max", "iPhone 14"];
const m = (v) => ({ value: v });
const c = (...n) => n.map((colour_name) => ({ colour_name, colour_slug: colour_name.toLowerCase().replace(/\W+/g, "-") }));

test("licences", () => {
  assert.equal(assessLicense({ License: m("cc-by-sa-4.0"), Artist: m("<a>Ann</a>") }).ok, true);
  assert.equal(assessLicense({ License: m("cc-by-sa-4.0"), Artist: m("<a>Ann</a>") }).author, "Ann");
  assert.equal(assessLicense({ License: m("cc0") }).ok, true);
  assert.equal(assessLicense({ License: m("pd") }).ok, true);
  assert.equal(assessLicense({ License: m("cc-by-nc-4.0"), Artist: m("A") }).ok, false);
  assert.equal(assessLicense({ License: m("cc-by-nd-4.0"), Artist: m("A") }).ok, false);
  assert.equal(assessLicense({ License: m("cc-by-4.0") }).ok, false, "credit required but no author");
  assert.equal(assessLicense({ License: m("fair use") }).ok, false);
  assert.equal(assessLicense({}).ok, false);
  assert.equal(assessLicense({ License: m("cc0"), NonFree: m("true") }).ok, false);
});
test("model names, longest first", () => {
  assert.deepEqual(mentionedModels("Back of iPhone 15 Pro Max", names), ["iPhone 15 Pro Max"]);
  assert.deepEqual(mentionedModels("Apple iPhone 15.jpg", names), ["iPhone 15"]);
  assert.deepEqual(mentionedModels("iPhone 14 and iPhone 15 Plus", names).sort(), ["iPhone 14", "iPhone 15 Plus"]);
  assert.deepEqual(mentionedModels("iPhone 150", names), []);
});
test("colours are never guessed", () => {
  const t = c("Black Titanium", "White Titanium", "Blue Titanium");
  assert.equal(matchColour("iPhone 15 Pro Black Titanium", t).colour_name, "Black Titanium");
  assert.equal(matchColour("iPhone 15 Pro", t), null);
  assert.equal(matchColour("Black Titanium next to Blue Titanium", t), null, "two colours is ambiguous");
  assert.equal(matchColour("in Black", t), null, "shorter word isn't the colour");
  assert.equal(matchColour("Blackberry", c("Black")), null);
  assert.equal(matchColour("PRODUCT RED iPhone", c("(PRODUCT)RED", "Blue")).colour_name, "(PRODUCT)RED");
  assert.equal(matchColour("deep-purple", c("Deep Purple")).colour_name, "Deep Purple");
});
test("image types", () => {
  assert.equal(imageType("Back of iPhone"), "back");
  assert.equal(imageType("Front view"), "front");
  assert.equal(imageType("side view"), "side");
  assert.equal(imageType("iPhone"), "product");
});
const page = (title, over = {}) => ({
  pageid: 7, title: `File:${title}.jpg`,
  imageinfo: [{ mime: "image/jpeg", width: 3000, height: 2000, url: "https://u/o.jpg", thumburl: "https://u/t.jpg", descriptionurl: "https://commons/f", sha1: "x",
    extmetadata: { License: m("cc-by-sa-4.0"), LicenseShortName: m("CC BY-SA 4.0"), LicenseUrl: m("https://creativecommons.org/licenses/by-sa/4.0"), Artist: m("Ann"), ...over } }]
});
const model = { model_name: "iPhone 15", colours: c("Blue", "Pink") };
test("a good file becomes a pending candidate with its credit", () => {
  const { candidate } = assessCommonsFile(page("Back view of iPhone 15 Blue"), model, names);
  assert.equal(candidate.colourSlug, "blue");
  assert.equal(candidate.imageType, "back");
  assert.equal(candidate.reviewStatus, "pending", "a person always confirms Commons images");
  assert.equal(candidate.downloadUrl, "https://u/t.jpg");
  assert.match(candidate.attribution, /by Ann, CC BY-SA 4\.0, via Wikimedia Commons/);
});
test("bad files are refused", () => {
  const skip = (title, over) => assessCommonsFile(page(title, over), model, names).skip;
  assert.ok(skip("iPhone 15 Blue screenshot"));
  assert.ok(skip("About iPhone 15 Blue"));
  assert.ok(skip("iPhone 15 Blue silicone case"));
  assert.ok(skip("iPhone 15 Plus Blue"), "a different model");
  assert.ok(skip("iPhone 15 no colour"));
  assert.ok(skip("iPhone 15 Blue", { License: m("cc-by-nc-4.0") }));
});
