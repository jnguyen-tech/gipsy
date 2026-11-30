// Nexus logo generator.
//
// This one file is the "source of truth" for the Nexus logo. It builds the
// logo as SVG (vector art, sharp at any size) and then renders every PNG/ICO
// the apps need, so the icon is identical on iPhone, Android, Windows, Mac and
// the web app.
//
// Run it after changing anything here:
//   cd branding
//   npm install playwright@1.49.1   (one time; it draws the SVG in Chromium)
//   npx playwright install chromium (one time)
//   node nexus_logo.mjs
//
// The "Nexus" mark: one glowing core (Gipsy, the router) linked to five nodes
// (the five agents), on a dark steel tile.

import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import { chromium } from 'playwright';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, '..');
const APP = join(REPO, 'gipsy_app');

// ---------- colours ----------
const C = {
  orange: '#FF8A1F',
  orangeHot: '#FFB347',
  orangeCore: '#FFE2A8',
  orangeDeep: '#C2500C',
  steelTop: '#4A505A',
  steelBottom: '#1A1D23',
  plate: '#14171C',
  plateEdge: '#6E7580',
  light: '#E6E9EE',
};

// ---------- geometry ----------
const CX = 512, CY = 530; // centre of the mark (a hair low, looks centred)
const NODE_R = 290; // distance from centre to each agent node

// Point on a circle; angle 0 = straight up, going clockwise.
const pt = (r, deg, cx = CX, cy = CY) => {
  const a = ((deg - 90) * Math.PI) / 180;
  return [cx + r * Math.cos(a), cy + r * Math.sin(a)];
};
const pentagon = (r, cx = CX, cy = CY) =>
  [0, 72, 144, 216, 288].map((d) => pt(r, d, cx, cy).map((v) => v.toFixed(1)).join(',')).join(' ');

// The mark itself (no background). `mode`:
//   'glow'  full colour, used on the app icon
//   'flat'  steel-white links with an orange core, used in the NEXUS lockup
//   'small' chunkier and without the outer ring, so it still reads at 16-48 px
function mark(mode = 'glow') {
  const small = mode === 'small';
  const flat = mode === 'flat';
  const link = flat ? C.light : 'url(#gLink)';
  const nodeRing = flat ? C.light : C.orange;
  const nodeR = small ? 70 : 56;
  const spokeW = small ? 34 : 22;
  const nodes = [0, 72, 144, 216, 288].map((d) => pt(small ? 300 : NODE_R, d));
  const coreR = small ? 150 : 122;

  let s = '';
  // Outer ring: each agent is linked to its two neighbours.
  if (!small) {
    const ring = nodes.map((p) => p.map((v) => v.toFixed(1)).join(',')).join(' ');
    s += `<polygon points="${ring}" fill="none" stroke="${flat ? C.light : C.orangeDeep}" stroke-opacity="${flat ? 0.55 : 0.9}" stroke-width="12" stroke-linejoin="round"/>`;
  }
  // Spokes: every agent is linked to the core (Gipsy routes to each one).
  for (const [i, p] of nodes.entries()) {
    const [x1, y1] = pt(coreR * 0.92, i * 72);
    s += `<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${p[0].toFixed(1)}" y2="${p[1].toFixed(1)}" stroke="${link}" stroke-width="${spokeW}" stroke-linecap="round"/>`;
  }
  // Agent nodes: a ring with a lit centre.
  for (const [x, y] of nodes) {
    s += `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${nodeR}" fill="${C.plate}" stroke="${nodeRing}" stroke-width="${small ? 26 : 18}"/>`;
    s += `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${small ? 22 : 18}" fill="${flat ? C.light : C.orangeHot}"/>`;
  }
  // The core: a pentagon inside a pentagon.
  s += `<polygon points="${pentagon(coreR)}" fill="url(#gCore)" stroke="${C.orangeHot}" stroke-width="10" stroke-linejoin="round"/>`;
  s += `<polygon points="${pentagon(coreR * 0.52)}" fill="${C.orangeCore}" opacity="0.95"/>`;

  // Glow: a blurred copy underneath makes the orange look lit from inside.
  if (mode === 'glow') return `<g filter="url(#fGlow)">${s}</g>${s}`;
  return s;
}

const defs = `
<defs>
  <linearGradient id="gTile" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0" stop-color="${C.steelTop}"/>
    <stop offset="1" stop-color="${C.steelBottom}"/>
  </linearGradient>
  <linearGradient id="gEdge" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0" stop-color="${C.plateEdge}"/>
    <stop offset="0.5" stop-color="#2A2E36"/>
    <stop offset="1" stop-color="#0B0D10"/>
  </linearGradient>
  <radialGradient id="gPlate" cx="0.5" cy="0.45" r="0.65">
    <stop offset="0" stop-color="#2A1A10"/>
    <stop offset="0.45" stop-color="#1B1D22"/>
    <stop offset="1" stop-color="${C.plate}"/>
  </radialGradient>
  <radialGradient id="gCore" cx="0.5" cy="0.5" r="0.6">
    <stop offset="0" stop-color="${C.orangeHot}"/>
    <stop offset="0.7" stop-color="${C.orange}"/>
    <stop offset="1" stop-color="${C.orangeDeep}"/>
  </radialGradient>
  <linearGradient id="gLink" x1="0" y1="0" x2="1" y2="1">
    <stop offset="0" stop-color="${C.orangeHot}"/>
    <stop offset="1" stop-color="${C.orange}"/>
  </linearGradient>
  <filter id="fGlow" x="-30%" y="-30%" width="160%" height="160%">
    <feGaussianBlur stdDeviation="18"/>
  </filter>
</defs>`;

const svg = (w, h, body) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}">${defs}${body}</svg>\n`;

// App icon with rounded corners (Windows, Mac, web, README).
function iconRounded(mode = 'glow') {
  return svg(1024, 1024, `
  <rect x="32" y="32" width="960" height="960" rx="216" fill="url(#gTile)"/>
  <rect x="88" y="88" width="848" height="848" rx="168" fill="url(#gPlate)" stroke="url(#gEdge)" stroke-width="8"/>
  <g transform="translate(512 512) scale(0.86) translate(-512 -512)">${mark(mode)}</g>`);
}

// Full-bleed square (iPhone/iPad round the corners themselves; also the
// "maskable" web icon and the Apple touch icon).
function iconSquare() {
  return svg(1024, 1024, `
  <rect width="1024" height="1024" fill="url(#gTile)"/>
  <rect x="72" y="72" width="880" height="880" rx="190" fill="url(#gPlate)" stroke="url(#gEdge)" stroke-width="8"/>
  <g transform="translate(512 512) scale(0.8) translate(-512 -512)">${mark('glow')}</g>`);
}

// Android adaptive icon foreground: just the mark, transparent around it.
// Android supplies the background colour and crops to its own shape.
function iconForeground() {
  return svg(1024, 1024, `<g transform="translate(512 512) scale(0.92) translate(-512 -512)">${mark('glow')}</g>`);
}

// ---------- NEXUS wordmark ----------
// Hand-drawn block letters (no font file needed), 200 units tall, then
// slanted 14 degrees for the "fast, technical" italic look.
const LETTERS = {
  N: { w: 170, d: 'M0,0 H44 L126,128 V0 H170 V200 H126 L44,72 V200 H0 Z' },
  E: { w: 146, d: 'M0,0 H146 L132,40 H44 V80 H124 V120 H44 V160 H140 L126,200 H0 Z' },
  X: { w: 176, d: 'M0,0 H50 L88,70 L126,0 H176 L113,100 L176,200 H126 L88,130 L50,200 H0 L63,100 Z' },
  U: { w: 166, d: 'M0,0 H44 V150 L54,160 H112 L122,150 V0 H166 V160 L126,200 H40 L0,160 Z' },
  S: { w: 160, d: 'M30,0 H160 L146,40 H54 L44,50 V72 L54,80 H130 L160,110 V170 L130,200 H0 L14,160 H106 L116,150 V128 L106,120 H30 L0,90 V30 Z' },
};
function wordmark(x, y, scale, color = C.light) {
  let cursor = 0, paths = '';
  for (const ch of 'NEXUS') {
    const L = LETTERS[ch];
    paths += `<path transform="translate(${cursor} 0)" d="${L.d}" fill-rule="evenodd"/>`;
    cursor += L.w + 28;
  }
  return {
    width: (cursor - 28 + 50) * scale,
    g: `<g transform="translate(${x} ${y}) scale(${scale}) translate(50 0) skewX(-14)" fill="${color}">${paths}</g>`,
  };
}

// Horizontal lockup: mark | NEXUS
function lockup() {
  const W = 1180, H = 320;
  const m = `<g transform="translate(170 160) scale(0.36) translate(-512 -530)">${mark('flat')}</g>`;
  const divider = `<polygon points="346,40 356,40 330,280 320,280" fill="${C.orange}"/>`;
  const wm = wordmark(360, 80, 0.8);
  return svg(W, H, m + divider + wm.g);
}

// README banner.
function banner() {
  const W = 1600, H = 520;
  const tile = `<g transform="translate(110 70) scale(0.37)">${iconRounded().replace(/^<svg[^>]*>|<\/svg>\n$/g, '').replace(defs, '')}</g>`;
  const wm = wordmark(560, 160, 0.85);
  const divider = `<polygon points="518,140 528,140 504,360 494,360" fill="${C.orange}"/>`;
  const sub = `<text x="568" y="400" font-family="Segoe UI, Roboto, Helvetica, Arial, sans-serif" font-size="34" letter-spacing="2" fill="#AEB4BE">Gipsy and five AI agents, running on my own PC</text>`;
  const bg = `
  <radialGradient id="gBg" cx="0.25" cy="0.5" r="0.9"><stop offset="0" stop-color="#22160E"/><stop offset="0.5" stop-color="#121418"/><stop offset="1" stop-color="#0A0C0F"/></radialGradient>
  <rect width="${W}" height="${H}" fill="url(#gBg)"/>`;
  return svg(W, H, bg + tile + divider + wm.g + sub);
}

// Brand sheet for the README: icon, small icon, lockup.
function brandSheet() {
  const W = 1500, H = 520;
  const strip = (s) => s.replace(/^<svg[^>]*>|<\/svg>\n$/g, '').replace(defs, '');
  const label = (x, t) => `<text x="${x}" y="470" text-anchor="middle" font-family="Segoe UI, Roboto, Helvetica, Arial, sans-serif" font-size="24" letter-spacing="3" fill="#8E95A0">${t}</text>`;
  return svg(W, H, `
  <rect width="${W}" height="${H}" fill="#0E1013"/>
  <g transform="translate(60 90) scale(0.3125)">${strip(iconRounded())}</g>
  ${label(220, 'APP ICON')}
  <g transform="translate(450 186) scale(0.125)">${strip(iconRounded('small'))}</g>
  ${label(514, 'SMALL (16-48 PX)')}
  <g transform="translate(680 170) scale(0.62)">${strip(lockup())}</g>
  ${label(1046, 'LOCKUP')}`);
}

// ---------- rendering ----------
const crcTable = new Int32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});
const crc32 = (buf) => {
  let c = -1;
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
};
const chunk = (type, data) => {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
};
// Encode raw RGBA pixels as PNG. alpha=false drops the alpha channel
// (Apple rejects App Store icons that have one).
function encodePng(w, h, rgba, alpha = true) {
  const bpp = alpha ? 4 : 3;
  const raw = Buffer.alloc((w * bpp + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * bpp + 1)] = 0;
    for (let x = 0; x < w; x++) {
      const s = (y * w + x) * 4, d = y * (w * bpp + 1) + 1 + x * bpp;
      raw[d] = rgba[s]; raw[d + 1] = rgba[s + 1]; raw[d + 2] = rgba[s + 2];
      if (alpha) raw[d + 3] = rgba[s + 3];
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = alpha ? 6 : 2;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0)),
  ]);
}
// A Windows .ico is just a small directory of PNGs.
function encodeIco(pngs) {
  const head = Buffer.alloc(6 + 16 * pngs.length);
  head.writeUInt16LE(0, 0); head.writeUInt16LE(1, 2); head.writeUInt16LE(pngs.length, 4);
  let offset = head.length;
  pngs.forEach(({ size, png }, i) => {
    const e = 6 + i * 16;
    head[e] = size >= 256 ? 0 : size; head[e + 1] = size >= 256 ? 0 : size;
    head.writeUInt16LE(1, e + 4); head.writeUInt16LE(32, e + 6);
    head.writeUInt32LE(png.length, e + 8); head.writeUInt32LE(offset, e + 12);
    offset += png.length;
  });
  return Buffer.concat([head, ...pngs.map((p) => p.png)]);
}

const browser = await chromium.launch();
const page = await browser.newPage();
await page.setContent('<html><body></body></html>');

// Draw an SVG straight at the target size (no blurry downscaling),
// optionally on a solid background colour.
async function raster(svgText, w, h, bg = null) {
  const data = await page.evaluate(async ({ svgText, w, h, bg }) => {
    const img = new Image();
    img.src = 'data:image/svg+xml;base64,' + btoa(unescape(encodeURIComponent(svgText)));
    await img.decode();
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const ctx = c.getContext('2d');
    if (bg) { ctx.fillStyle = bg; ctx.fillRect(0, 0, w, h); }
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, w, h);
    // Send the pixels back as base64 (much faster than a giant number list).
    const px = ctx.getImageData(0, 0, w, h).data;
    let bin = '';
    for (let i = 0; i < px.length; i += 0x8000) bin += String.fromCharCode.apply(null, px.subarray(i, i + 0x8000));
    return btoa(bin);
  }, { svgText, w, h, bg });
  return new Uint8Array(Buffer.from(data, 'base64'));
}
function out(path, buf) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, buf);
  console.log('wrote', path.replace(REPO + '/', ''));
}
async function png(path, svgText, w, h = w, { alpha = true, bg = null } = {}) {
  out(path, encodePng(w, h, await raster(svgText, w, h, bg), alpha));
}

const rounded = iconRounded();
const roundedSmall = iconRounded('small');
const square = iconSquare();
const fg = iconForeground();
const pick = (s) => (s <= 48 ? roundedSmall : rounded);

// 1) Vector sources, kept in the repo.
out(join(HERE, 'nexus-icon.svg'), rounded);
out(join(HERE, 'nexus-icon-small.svg'), roundedSmall);
out(join(HERE, 'nexus-icon-square.svg'), square);
out(join(HERE, 'nexus-lockup.svg'), lockup());
out(join(HERE, 'nexus-mark.svg'), svg(1024, 1024, mark('glow')));

// 2) In-app logo (Flutter asset) + 1024 masters.
await png(join(APP, 'assets/brand/nexus.png'), rounded, 512);
await png(join(APP, 'assets/brand/nexus_lockup.png'), lockup(), 1180, 320);
await png(join(APP, 'assets/icon/nexus_1024.png'), rounded, 1024);
await png(join(APP, 'assets/icon/nexus_square_1024.png'), square, 1024, 1024, { alpha: false });
await png(join(APP, 'assets/icon/nexus_foreground_1024.png'), fg, 1024);

// 3) iPhone / iPad: square, no alpha.
const ios = join(APP, 'ios/Runner/Assets.xcassets/AppIcon.appiconset');
for (const [name, px] of [
  ['20x20@1x', 20], ['20x20@2x', 40], ['20x20@3x', 60], ['29x29@1x', 29], ['29x29@2x', 58], ['29x29@3x', 87],
  ['40x40@1x', 40], ['40x40@2x', 80], ['40x40@3x', 120], ['50x50@1x', 50], ['50x50@2x', 100], ['57x57@1x', 57],
  ['57x57@2x', 114], ['60x60@2x', 120], ['60x60@3x', 180], ['72x72@1x', 72], ['72x72@2x', 144], ['76x76@1x', 76],
  ['76x76@2x', 152], ['83.5x83.5@2x', 167], ['1024x1024@1x', 1024],
]) await png(join(ios, `Icon-App-${name}.png`), square, px, px, { alpha: false });

// 4) Android: legacy launcher icons + adaptive foreground.
const res = join(APP, 'android/app/src/main/res');
for (const [dpi, px, fgPx] of [['mdpi', 48, 108], ['hdpi', 72, 162], ['xhdpi', 96, 216], ['xxhdpi', 144, 324], ['xxxhdpi', 192, 432]]) {
  await png(join(res, `mipmap-${dpi}/launcher_icon.png`), pick(px), px);
  await png(join(res, `mipmap-${dpi}/ic_launcher.png`), pick(px), px);
  await png(join(res, `drawable-${dpi}/ic_launcher_foreground.png`), fg, fgPx);
}

// 5) Mac.
const mac = join(APP, 'macos/Runner/Assets.xcassets/AppIcon.appiconset');
for (const px of [16, 32, 64, 128, 256, 512, 1024]) await png(join(mac, `app_icon_${px}.png`), pick(px), px);

// 6) Windows .ico (several sizes in one file so Explorer and the taskbar stay sharp).
const icoSizes = [16, 24, 32, 48, 64, 128, 256];
const icoPngs = [];
for (const px of icoSizes) icoPngs.push({ size: px, png: encodePng(px, px, await raster(pick(px), px, px)) });
out(join(APP, 'windows/runner/resources/app_icon.ico'), encodeIco(icoPngs));

// 7) Web app / PWA.
const web = join(APP, 'web');
await png(join(web, 'favicon.png'), roundedSmall, 32);
await png(join(web, 'icons/Icon-192.png'), rounded, 192);
await png(join(web, 'icons/Icon-512.png'), rounded, 512);
await png(join(web, 'icons/Icon-maskable-192.png'), square, 192, 192, { alpha: false });
await png(join(web, 'icons/Icon-maskable-512.png'), square, 512, 512, { alpha: false });
await png(join(web, 'icons/apple-touch-icon.png'), square, 180, 180, { alpha: false });

// 8) README images.
await png(join(REPO, 'docs/images/banner.png'), banner(), 1600, 520);
await png(join(REPO, 'docs/images/nexus-brand.png'), brandSheet(), 1500, 520);

await browser.close();
