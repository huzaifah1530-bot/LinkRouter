// Generates LinkRouter's app icon (every iPhone/iPad size) and the Safari extension icons.
// No dependencies: shapes are rendered with 4x4 supersampling and written as PNG.
// Run: node tools/generate-icons.mjs
import { deflateSync } from "node:zlib";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

// ---------------------------------------------------------------- PNG encoding
const crcTable = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
function encodePNG(size, rgba, opaque) {
  const ch = opaque ? 3 : 4;
  const stride = size * ch + 1;
  const raw = Buffer.alloc(stride * size);
  for (let y = 0; y < size; y++) {
    raw[y * stride] = 0;
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4;
      const o = y * stride + 1 + x * ch;
      raw[o] = rgba[i];
      raw[o + 1] = rgba[i + 1];
      raw[o + 2] = rgba[i + 2];
      if (!opaque) raw[o + 3] = rgba[i + 3];
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = opaque ? 2 : 6;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

// ---------------------------------------------------------------- Glyph geometry
// Unit square coordinates (0..1, y down). A "route": start dot -> curved path -> arrow.
function quad(p0, p1, p2, t) {
  const u = 1 - t;
  return [u * u * p0[0] + 2 * u * t * p1[0] + t * t * p2[0], u * u * p0[1] + 2 * u * t * p1[1] + t * t * p2[1]];
}

const raw = (() => {
  const P0 = [0.3, 0.7], P1 = [0.3, 0.36], P2 = [0.6, 0.36];
  const points = [];
  for (let i = 0; i <= 48; i++) points.push(quad(P0, P1, P2, i / 48));
  return {
    stroke: 0.045, // half-width
    path: points,
    dot: { c: [0.3, 0.72], r: 0.085 },
    head: [[0.79, 0.36], [0.585, 0.205], [0.585, 0.515]],
  };
})();

// Centre the glyph on its bounding box.
const glyph = (() => {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const take = ([x, y], pad = 0) => {
    minX = Math.min(minX, x - pad); maxX = Math.max(maxX, x + pad);
    minY = Math.min(minY, y - pad); maxY = Math.max(maxY, y + pad);
  };
  raw.path.forEach((p) => take(p, raw.stroke));
  take(raw.dot.c, raw.dot.r);
  raw.head.forEach((p) => take(p));
  const dx = 0.5 - (minX + maxX) / 2;
  const dy = 0.5 - (minY + maxY) / 2;
  const move = ([x, y]) => [x + dx, y + dy];
  return {
    stroke: raw.stroke,
    path: raw.path.map(move),
    dot: { c: move(raw.dot.c), r: raw.dot.r },
    head: raw.head.map(move),
  };
})();

function segDist2(px, py, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  let t = ((px - a[0]) * dx + (py - a[1]) * dy) / (dx * dx + dy * dy);
  t = Math.max(0, Math.min(1, t));
  const x = a[0] + t * dx - px, y = a[1] + t * dy - py;
  return x * x + y * y;
}
function inTriangle(px, py, [a, b, c]) {
  const s = (p, q) => (q[0] - p[0]) * (py - p[1]) - (q[1] - p[1]) * (px - p[0]);
  const d1 = s(a, b), d2 = s(b, c), d3 = s(c, a);
  const neg = d1 < 0 || d2 < 0 || d3 < 0, pos = d1 > 0 || d2 > 0 || d3 > 0;
  return !(neg && pos);
}
function inGlyph(u, v) {
  const { c, r } = glyph.dot;
  if ((u - c[0]) ** 2 + (v - c[1]) ** 2 <= r * r) return true;
  if (inTriangle(u, v, glyph.head)) return true;
  const w2 = glyph.stroke * glyph.stroke;
  for (let i = 1; i < glyph.path.length; i++) if (segDist2(u, v, glyph.path[i - 1], glyph.path[i]) <= w2) return true;
  return false;
}

// ---------------------------------------------------------------- Rendering
const TOP_LEFT = [86, 146, 255];
const BOTTOM_RIGHT = [118, 68, 245];

function background(u, v) {
  const t = Math.min(1, Math.max(0, (u + v) / 2));
  const base = TOP_LEFT.map((c, k) => c + (BOTTOM_RIGHT[k] - c) * t);
  // Soft highlight in the top-left.
  const h = Math.max(0, 1 - Math.hypot(u - 0.25, v - 0.15) / 0.75) * 0.18;
  return base.map((c) => c + (255 - c) * h);
}

function insideRoundedSquare(u, v, radius) {
  const cx = Math.max(radius, Math.min(1 - radius, u));
  const cy = Math.max(radius, Math.min(1 - radius, v));
  return (u - cx) ** 2 + (v - cy) ** 2 <= radius * radius;
}

/** mode: "app" (opaque square, iOS masks it), "tile" (rounded, transparent corners), "glyph" (black glyph on transparent). */
function render(size, mode) {
  const rgba = new Uint8ClampedArray(size * size * 4);
  const S = 4;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < S; sy++) {
        for (let sx = 0; sx < S; sx++) {
          const u = (x + (sx + 0.5) / S) / size;
          const v = (y + (sy + 0.5) / S) / size;
          const onGlyph = inGlyph(u, v);
          if (mode === "glyph") {
            if (onGlyph) a += 1;
            continue;
          }
          if (mode === "tile" && !insideRoundedSquare(u, v, 0.225)) continue;
          const [br, bg, bb] = onGlyph ? [255, 255, 255] : background(u, v);
          r += br; g += bg; b += bb; a += 1;
        }
      }
      const i = (y * size + x) * 4;
      const n = S * S;
      if (mode === "glyph") {
        rgba[i] = 0; rgba[i + 1] = 0; rgba[i + 2] = 0;
        rgba[i + 3] = Math.round((a / n) * 255);
      } else {
        // Colours are averaged over covered samples; alpha is the coverage.
        const covered = Math.max(1, a);
        rgba[i] = r / covered;
        rgba[i + 1] = g / covered;
        rgba[i + 2] = b / covered;
        rgba[i + 3] = mode === "app" ? 255 : Math.round((a / n) * 255);
      }
    }
  }
  return encodePNG(size, rgba, mode === "app");
}

function write(path, data) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, data);
}

// ---------------------------------------------------------------- App icon set
const iconSet = resolve(root, "ios/LinkRouterApp/Assets.xcassets/AppIcon.appiconset");
const entries = [
  { idiom: "iphone", size: 20, scales: [2, 3] },
  { idiom: "iphone", size: 29, scales: [2, 3] },
  { idiom: "iphone", size: 40, scales: [2, 3] },
  { idiom: "iphone", size: 60, scales: [2, 3] },
  { idiom: "ipad", size: 20, scales: [1, 2] },
  { idiom: "ipad", size: 29, scales: [1, 2] },
  { idiom: "ipad", size: 40, scales: [1, 2] },
  { idiom: "ipad", size: 76, scales: [1, 2] },
  { idiom: "ipad", size: 83.5, scales: [2] },
  { idiom: "ios-marketing", size: 1024, scales: [1] },
];
const images = [];
const rendered = new Map();
for (const entry of entries) {
  for (const scale of entry.scales) {
    const px = Math.round(entry.size * scale);
    const filename = `AppIcon-${px}.png`;
    if (!rendered.has(px)) {
      write(resolve(iconSet, filename), render(px, "app"));
      rendered.set(px, filename);
    }
    images.push({ filename, idiom: entry.idiom, scale: `${scale}x`, size: `${entry.size}x${entry.size}` });
  }
}
writeFileSync(resolve(iconSet, "Contents.json"), JSON.stringify({ images, info: { author: "xcode", version: 1 } }, null, 2) + "\n");

// ---------------------------------------------------------------- Safari extension
for (const s of [48, 96, 128, 256, 512]) write(resolve(root, `ios/SafariExtension/Resources/images/icon-${s}.png`), render(s, "tile"));
for (const s of [16, 19, 32, 38, 48, 72]) write(resolve(root, `ios/SafariExtension/Resources/images/toolbar-${s}.png`), render(s, "glyph"));
console.log(`Icons written: ${rendered.size} app icon sizes, 5 extension icons, 6 toolbar icons`);
