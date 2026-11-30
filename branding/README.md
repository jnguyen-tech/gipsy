# Nexus logo

The Nexus mark is one glowing core (Gipsy, the router) linked to five nodes (the specialist agents), on a dark steel tile. The **NEXUS** wordmark is made of hand-drawn block letters slanted 14 degrees, so no font file is needed.

## Files

| File | What it is | Used for |
|---|---|---|
| `nexus_logo.mjs` | The logo drawn as code, plus the exporter | Change the logo here |
| `nexus-icon.svg` | Icon with rounded corners | Windows, Mac, web, in-app logo |
| `nexus-icon-small.svg` | Chunkier version without the outer ring | Sizes 16 to 48 px, where thin lines vanish |
| `nexus-icon-square.svg` | Full square, no transparency | iPhone/iPad (iOS rounds the corners itself), Apple touch icon, maskable web icon |
| `nexus-mark.svg` | The mark alone, no tile | Android adaptive icon foreground, stickers, slides |
| `nexus-lockup.svg` | Mark, orange divider, NEXUS | README, LinkedIn, splash screens |

## Why it is built this way

* **Vector first.** SVG is a list of shapes, not pixels, so it stays sharp at any size. The PNGs are all made from it, so every platform shows the exact same logo.
* **Each platform wants something different.** iOS rejects icons with transparency and crops the corners itself, so it gets the full square. Android "adaptive icons" are a foreground layer on a colour that the phone crops to a circle or squircle, so it gets the mark alone. Windows packs many sizes into one `.ico` so the taskbar (small) and desktop (large) both look crisp.
* **A small version.** At 16 to 32 px the thin outer ring turns to mush, so small sizes use thicker lines and drop the ring.

## Regenerate the icons

```
cd branding
npm install playwright@1.49.1
npx playwright install chromium
node nexus_logo.mjs
```

The script draws each SVG in a headless Chromium at the exact size needed (sharper than shrinking one big PNG), then writes every icon straight into `gipsy_app/` and the README images into `docs/images/`.
