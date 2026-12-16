# iPhone image catalogue

Downloads properly licensed iPhone images into Nebula's own Supabase Storage, with their source and licence in the database. The website only ever reads from Supabase.

**Do not upload this `tools` folder to your web host.** It is for running on your own computer.

## Why these sources

| Source | Colour-level images | Right to store and publish on a shop | Decision |
|---|---|---|---|
| mobileapi.dev | No. About 6 images per model, not per colour | Terms ban bulk storage, mirroring and publishing images on public sites without written permission | Not used for images |
| GSMArena | No colour labelling | Terms allow personal, non-commercial use only | Not used |
| apple.com / Apple Newsroom | Yes | No open licence. Apple's Guidelines require express written permission for its photographs | Only with Apple's written permission |
| Wikimedia Commons | Partial: 125 usable photos, 49 of 148 colours (dry run, 31 Oct 2026) | Yes for CC0, public domain, CC BY and CC BY-SA, with credit | **Used, with human review** |
| Your own or licensed photos | Whatever you add | Yes | **Used to fill the gaps** |

Icecat and TechSpecs could not be assessed (their pages weren't readable by automated tools). Check them by hand if you want licensed studio images.

This is a practical reading of published terms, not legal advice. CC licences cover the photographer's copyright, not Apple's trademarks, so have your lawyer check how you use them.

## How it works

1. `catalogue.json` holds the models and colours from Apple's [Identify your iPhone model](https://support.apple.com/en-us/108044) page.
2. `ingest.mjs` reads a source, and refuses anything without an allowed licence, a stated colour, and a clear product subject. Colours are never guessed.
3. Images are validated, converted to WebP (longest edge 1600px, metadata removed) and uploaded to `iphone-assets/{model-slug}/{colour-slug}/{image-type}-{hash}.webp`.
4. Commons images start as **Needs review** and are invisible to customers until approved under **iPhone images** in the dashboard.

## First-time setup

1. Paste `supabase/iphone-catalogue.sql` into the Supabase SQL Editor and press Run.
2. In this folder, run `npm install`.
3. Copy `.env.example` to `.env.local` and fill it in. Use a newly created secret key.

## Running it

```bash
node --env-file=.env.local ingest.mjs --dry-run    # shows what it would do; changes nothing
node --env-file=.env.local ingest.mjs              # downloads and uploads
node --env-file=.env.local ingest.mjs --models=iphone-15,iphone-15-pro
```

Run it again whenever you like. It skips what's already stored, including anything you rejected, retries what failed, and never overwrites a stored image. An interrupted run continues where it stopped. Each run writes a log to `logs/`.

## Adding photos you own or have permission to use

For a few photos, use **Add photo** in the dashboard. For many:

```
imports/
  sources.json
  iphone-15/blue/back.jpg
  iphone-15/blue/front.jpg
```

```json
{ "default": { "source_name": "Nebula Technologies", "license_name": "Own photo" } }
```

Then run `node --env-file=.env.local ingest.mjs --source=manual`. These are approved straight away. `sources.json` can also have an entry for a model, a colour or a single file, using its path as the key.

## Maintenance

- **New iPhone or colour:** add it to `catalogue.json`, then run the script. Nothing is deleted when something is removed from that file.
- **Check coverage:** the dashboard shows how many colours have a live photo.
- **Credits:** the gallery shows each photo's credit automatically. Don't remove it: CC BY and CC BY-SA require it.
# NEBULA
