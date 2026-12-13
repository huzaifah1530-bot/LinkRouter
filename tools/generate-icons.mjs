// Generates LinkRouter's app icon and Safari extension icons as PNGs (no dependencies).
// Run: node tools/generate-icons.mjs
import { deflateSync } from "node:zlib";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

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
function png(size, rgba, opaque) {
  const channels = opaque ? 3 : 4;
  const raw = Buffer.alloc((size * channels + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * channels + 1)] = 0;
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4;
      const o = y * (size * channels + 1) + 1 + x * channels;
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
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw, { level: 9 })), chunk("IEND", Buffer.alloc(0))]);
}

const clamp = (v) => Math.max(0, Math.min(1, v));
function segDist(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay;
  const t = clamp(((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}
function triCoverage(px, py, [a, b, c], aa) {
  // Signed distance approximation to a triangle.
  const edges = [[a, b], [b, c], [c, a]];
  let inside = true;
  let minD = Infinity;
  for (const [p, q] of edges) {
    const cross = (q[0] - p[0]) * (py - p[1]) - (q[1] - p[1]) * (px - p[0]);
    if (cross < 0) inside = false;
    minD = Math.min(minD, segDist(px, py, p[0], p[1], q[0], q[1]));
  }
  return inside ? clamp(0.5 + minD / aa) : clamp(0.5 - minD / aa);
}
function roundedRectAlpha(x, y, s, r) {
  const cx = Math.max(r, Math.min(s - r, x)), cy = Math.max(r, Math.min(s - r, y));
  const d = Math.hypot(x - cx, y - cy) - r;
  return clamp(0.5 - d);
}

/** Glyph in unit coordinates: a stem that splits into two arrows (a link being routed). */
function glyphCoverage(u, v, px) {
  const w = 0.075; // stroke half-width
  const aa = px;
  const segments = [
    [0.5, 0.82, 0.5, 0.55],
    [0.5, 0.56, 0.3, 0.36],
    [0.5, 0.56, 0.7, 0.36],
  ];
  let cov = 0;
  for (const [ax, ay, bx, by] of segments) cov = Math.max(cov, clamp((w - segDist(u, v, ax, ay, bx, by)) / aa + 0.5));
  const heads = [
    [[0.2, 0.26], [0.42, 0.28], [0.22, 0.48]],
    [[0.8, 0.26], [0.78, 0.48], [0.58, 0.28]],
  ];
  for (const tri of heads) cov = Math.max(cov, triCoverage(u, v, tri.map(([x, y]) => [x, y]), aa));
  return cov;
}

function render(size, { opaque, rounded, glyphOnly = false }) {
  const rgba = new Uint8ClampedArray(size * size * 4);
  const top = [64, 132, 255], bottom = [123, 76, 255];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4;
      const u = (x + 0.5) / size, v = (y + 0.5) / size;
      const t = clamp((u + v) / 2);
      const bg = top.map((c, k) => c + (bottom[k] - c) * t);
      const g = glyphCoverage(u, v, 1 / size);
      let alpha = 1;
      if (rounded) alpha = roundedRectAlpha(x + 0.5, y + 0.5, size, size * 0.225);
      if (glyphOnly) {
        rgba[i] = 0; rgba[i + 1] = 0; rgba[i + 2] = 0;
        rgba[i + 3] = Math.round(g * 255);
        continue;
      }
      rgba[i] = bg[0] + (255 - bg[0]) * g;
      rgba[i + 1] = bg[1] + (255 - bg[1]) * g;
      rgba[i + 2] = bg[2] + (255 - bg[2]) * g;
      rgba[i + 3] = opaque ? 255 : Math.round(alpha * 255);
    }
  }
  return png(size, rgba, opaque);
}

function write(path, data) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, data);
}

write(resolve(root, "ios/LinkRouterApp/Assets.xcassets/AppIcon.appiconset/AppIcon-1024.png"), render(1024, { opaque: true, rounded: false }));
for (const s of [48, 96, 128, 256, 512]) write(resolve(root, `ios/SafariExtension/Resources/images/icon-${s}.png`), render(s, { opaque: false, rounded: true }));
for (const s of [16, 19, 32, 38, 48, 72]) write(resolve(root, `ios/SafariExtension/Resources/images/toolbar-${s}.png`), render(s, { opaque: false, rounded: false, glyphOnly: true }));
console.log("Icons written");
