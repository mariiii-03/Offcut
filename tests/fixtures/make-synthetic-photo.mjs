// SYNTHETIC FIXTURE GENERATOR. Produces a generated image that imitates an
// overhead photo of paper scraps on a dark matte surface. It is NOT a real
// photograph and cannot stand in for real-photo verification.
// Usage: node tests/fixtures/make-synthetic-photo.mjs
import { writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

const W = 1600, H = 1200;
let seed = 7;
const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);

// Torn-edge polygon: radial outline with low-frequency jitter.
function scrap(cx, cy, rx, ry, rot, jag) {
  const n = 180, pts = [];
  const ph = [rnd() * 6, rnd() * 6, rnd() * 6];
  for (let i = 0; i < n; i++) {
    const t = (i / n) * Math.PI * 2;
    const j = 1 + jag * (0.5 * Math.sin(3 * t + ph[0]) + 0.3 * Math.sin(7 * t + ph[1]) + 0.2 * Math.sin(17 * t + ph[2]))
      + (rnd() - 0.5) * jag * 0.25;
    const x = Math.cos(t) * rx * j, y = Math.sin(t) * ry * j;
    pts.push([cx + x * Math.cos(rot) - y * Math.sin(rot), cy + x * Math.sin(rot) + y * Math.cos(rot)]);
  }
  return pts;
}
function inside(pts, x, y) {
  let c = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i], [xj, yj] = pts[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}
const rectPoly = (cx, cy, w, h, rot) =>
  [[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]].map(([x, y]) => [
    cx + x * Math.cos(rot) - y * Math.sin(rot), cy + x * Math.sin(rot) + y * Math.cos(rot),
  ]);

// Variants (all synthetic): default | second (different scraps) | touching (two
// scraps overlap: merged-piece warning) | edge (a scrap crosses the photo edge: rejected).
const variant = process.argv[2] ?? 'default';
const base = [
  { poly: scrap(330, 300, 190, 120, 0.2, 0.12), rgb: [214, 72, 58], stripe: true },
  { poly: scrap(860, 280, 150, 150, 0, 0.08), rgb: [238, 202, 84] },
  { poly: rectPoly(1300, 330, 260, 170, -0.15), rgb: [62, 128, 196], dots: true },
  { poly: scrap(400, 840, 120, 230, 0.6, 0.1), rgb: [236, 232, 220], lines: true },
  { poly: scrap(860, 850, 210, 110, -0.3, 0.15), rgb: [92, 160, 104] },
  { poly: [[1150, 700], [1460, 760], [1250, 1050]], rgb: [222, 140, 176] },
];
const variants = {
  default: () => base,
  second: () => [
    { poly: scrap(300, 260, 140, 140, 0, 0.1), rgb: [240, 170, 60] },
    { poly: rectPoly(760, 250, 380, 120, 0.1), rgb: [70, 90, 170], stripe: true },
    { poly: scrap(1280, 300, 170, 200, -0.4, 0.12), rgb: [120, 180, 90] },
    { poly: [[200, 620], [560, 640], [380, 1000]], rgb: [200, 60, 90] },
    { poly: scrap(800, 820, 230, 150, 0.2, 0.14), rgb: [235, 228, 210], lines: true },
    { poly: rectPoly(1300, 860, 220, 220, 0.5), rgb: [90, 170, 190], dots: true },
    { poly: scrap(1010, 520, 70, 90, 0, 0.1), rgb: [250, 220, 120] },
  ],
  touching: () => [...base.slice(0, 3), { poly: rectPoly(800, 800, 480, 70, 0), rgb: [92, 160, 104] }, { poly: rectPoly(595, 990, 70, 330, 0), rgb: [222, 140, 176] }],
  edge: () => [...base.slice(0, 5), { poly: rectPoly(1545, 700, 170, 180, 0), rgb: [222, 140, 176] }],
};
const pieces = variants[variant]?.();
if (!pieces) throw new Error(`unknown variant ${variant}`);
const boxes = pieces.map(({ poly }) => {
  const xs = poly.map((p) => p[0]), ys = poly.map((p) => p[1]);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
});

const raw = Buffer.alloc((W * 3 + 1) * H);
for (let y = 0; y < H; y++) {
  raw[y * (W * 3 + 1)] = 0;
  for (let x = 0; x < W; x++) {
    // Matte charcoal board with slight vignette and sensor noise.
    const v = 1 - 0.06 * (((x - W / 2) / W) ** 2 + ((y - H / 2) / H) ** 2);
    let c = [44 * v, 46 * v, 50 * v], n = 5;
    for (let k = pieces.length - 1; k >= 0; k--) {
      const b = boxes[k], p = pieces[k];
      if (x < b[0] || x > b[2] || y < b[1] || y > b[3] || !inside(p.poly, x + 0.5, y + 0.5)) continue;
      const fibre = 8 * Math.sin(x * 0.9 + y * 0.13) * Math.sin(y * 0.7);
      c = p.rgb.map((ch) => ch + fibre);
      if (p.stripe && Math.floor((x + y) / 24) % 2) c = c.map((ch, i) => ch - [40, 20, 15][i]);
      if (p.dots && ((x % 30) - 15) ** 2 + ((y % 30) - 15) ** 2 < 36) c = [240, 240, 235];
      if (p.lines && y % 28 < 2) c = [150, 170, 210];
      n = 7;
      break;
    }
    const o = y * (W * 3 + 1) + 1 + x * 3;
    for (let i = 0; i < 3; i++) raw[o + i] = Math.max(0, Math.min(255, Math.round(c[i] + (rnd() - 0.5) * 2 * n)));
  }
}

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const cr = Buffer.alloc(4); cr.writeUInt32BE(crc(td));
  return Buffer.concat([len, td, cr]);
};
const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4); ihdr[8] = 8; ihdr[9] = 2;
const png = Buffer.concat([
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
  chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0)),
]);
const out = new URL(variant === 'default' ? './synthetic-scraps.png' : `./synthetic-scraps-${variant}.png`, import.meta.url);
writeFileSync(out, png);
console.log(`wrote ${out.pathname} (${W}x${H}, ${pieces.length} synthetic scraps)`);
