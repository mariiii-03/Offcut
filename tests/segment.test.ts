import { describe, expect, it } from 'vitest';
import {
  SegmentError,
  convexHullArea,
  readingOrder,
  segmentImage,
  type RGBAImage,
} from '../src/core/segment';

// Deterministic PRNG so fixtures are reproducible.
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

type Shape = (x: number, y: number) => boolean;
interface Paint { shape: Shape; rgb: [number, number, number]; texture?: number }

function makeImage(w: number, h: number, bg: [number, number, number], paints: Paint[], noise = 6, seed = 1): RGBAImage {
  const r = rng(seed);
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let c = bg;
      let tex = noise;
      for (const p of paints) if (p.shape(x, y)) { c = p.rgb; tex = p.texture ?? noise; }
      const i = (y * w + x) * 4;
      const n = () => (r() - 0.5) * 2 * tex;
      data[i] = c[0] + n();
      data[i + 1] = c[1] + n();
      data[i + 2] = c[2] + n();
      data[i + 3] = 255;
    }
  }
  return { width: w, height: h, data };
}

const rect = (x0: number, y0: number, w: number, h: number): Shape => (x, y) => x >= x0 && x < x0 + w && y >= y0 && y < y0 + h;
const circle = (cx: number, cy: number, rad: number): Shape => (x, y) => (x - cx) ** 2 + (y - cy) ** 2 <= rad * rad;
const tri = (x0: number, y0: number, s: number): Shape => (x, y) => y >= y0 && y < y0 + s && x >= x0 && x - x0 <= y - y0;

const BG: [number, number, number] = [30, 32, 36];

function scene(seed = 1): RGBAImage {
  return makeImage(640, 480, BG, [
    { shape: rect(60, 50, 120, 80), rgb: [220, 60, 50], texture: 18 }, // red, 120x80
    { shape: circle(400, 100, 50), rgb: [240, 220, 90], texture: 12 }, // yellow, d=101
    { shape: tri(80, 260, 150), rgb: [70, 140, 220], texture: 10 }, // blue triangle
    { shape: rect(380, 300, 60, 140), rgb: [235, 235, 225], texture: 8 }, // white, 60x140
    { shape: rect(560, 420, 2, 2), rgb: [255, 255, 255] }, // speck (noise)
  ], 6, seed);
}

describe('segmentImage', () => {
  it('extracts separated pieces with exact bounds and stable reading-order IDs', () => {
    const res = segmentImage(scene());
    expect(res.components.map((c) => c.id)).toEqual(['P01', 'P02', 'P03', 'P04']);
    const [red, yellow, blue, white] = res.components;
    expect(red.bounds).toEqual({ x: 60, y: 50, width: 120, height: 80 });
    expect(yellow.bounds).toEqual({ x: 350, y: 50, width: 101, height: 101 });
    expect(blue.bounds).toEqual({ x: 80, y: 260, width: 150, height: 150 });
    expect(white.bounds).toEqual({ x: 380, y: 300, width: 60, height: 140 });
    expect(res.noiseRemoved).toBeGreaterThanOrEqual(0);
    expect(res.background.every((v, i) => Math.abs(v - BG[i]) <= 2)).toBe(true);
  });

  it('preserves relative dimensions (ratios match source geometry)', () => {
    const [red, , , white] = segmentImage(scene()).components;
    expect(red.bounds.width / white.bounds.width).toBeCloseTo(2, 5);
    expect(white.bounds.height / red.bounds.height).toBeCloseTo(1.75, 5);
  });

  it('is deterministic across repeat extraction and varied sensor noise', () => {
    const a = segmentImage(scene(1)).components.map((c) => [c.id, c.bounds]);
    const b = segmentImage(scene(1)).components.map((c) => [c.id, c.bounds]);
    const c = segmentImage(scene(99)).components.map((c) => [c.id, c.bounds]);
    expect(b).toEqual(a);
    expect(c).toEqual(a);
  });

  it('produces transparent crops that follow the piece outline', () => {
    const blue = segmentImage(scene()).components[2];
    const { width, data } = blue.crop;
    const alpha = (x: number, y: number) => data[(y * width + x) * 4 + 3];
    expect(alpha(140, 20)).toBe(0); // above the diagonal: outside the triangle
    expect(alpha(20, 140)).toBe(255); // below the diagonal: inside
    expect(alpha(0, 0)).toBe(0); // edge pixel eroded to remove halo
    const [r, g, b] = [data[(140 * width + 20) * 4], data[(140 * width + 20) * 4 + 1], data[(140 * width + 20) * 4 + 2]];
    expect(Math.abs(r - 70) <= 10 && Math.abs(g - 140) <= 10 && Math.abs(b - 220) <= 10).toBe(true);
  });

  it('fills enclosed holes caused by background-coloured print on a piece', () => {
    const img = makeImage(400, 400, BG, [
      { shape: rect(100, 100, 200, 200), rgb: [230, 200, 160] },
      { shape: rect(180, 180, 40, 40), rgb: BG },
    ]);
    const [p] = segmentImage(img).components;
    expect(p.area).toBe(200 * 200);
  });

  it('warns when two pieces touch and merge into one component', () => {
    const img = makeImage(400, 400, BG, [
      { shape: rect(50, 50, 200, 30), rgb: [220, 60, 50] },
      { shape: rect(50, 80, 30, 200), rgb: [70, 140, 220] },
    ]);
    const res = segmentImage(img);
    expect(res.components).toHaveLength(1);
    expect(res.warnings.some((w) => w.code === 'POSSIBLY_MERGED')).toBe(true);
  });

  it('rejects a piece touching the photo edge', () => {
    const img = makeImage(400, 400, BG, [{ shape: rect(0, 150, 100, 60), rgb: [220, 60, 50] }]);
    expect(() => segmentImage(img)).toThrowError(expect.objectContaining({ code: 'PIECE_TOUCHES_EDGE' }));
  });

  it('rejects a photo with no contrasting pieces', () => {
    const img = makeImage(400, 400, BG, [{ shape: rect(100, 100, 100, 100), rgb: [38, 40, 44] }]);
    expect(() => segmentImage(img)).toThrowError(expect.objectContaining({ code: 'NO_PIECES' }));
  });

  it('rejects a non-uniform background', () => {
    const img = makeImage(400, 400, [128, 128, 128], [], 90);
    expect(() => segmentImage(img)).toThrowError(expect.objectContaining({ code: 'BACKGROUND_NOT_UNIFORM' }));
  });

  it('rejects photos that are too small', () => {
    const img = makeImage(200, 150, BG, []);
    expect(() => segmentImage(img)).toThrow(SegmentError);
  });
});

describe('geometry helpers', () => {
  it('computes convex hull area', () => {
    expect(convexHullArea([[0, 0], [4, 0], [4, 3], [0, 3], [2, 1]])).toBe(12);
  });

  it('orders items by rows then columns', () => {
    const items = [
      { n: 'c', cx: 10, cy: 105, h: 40 },
      { n: 'b', cx: 200, cy: 12, h: 40 },
      { n: 'a', cx: 20, cy: 0, h: 40 },
      { n: 'd', cx: 150, cy: 98, h: 40 },
    ];
    expect(readingOrder(items).map((i) => i.n)).toEqual(['a', 'b', 'c', 'd']);
  });
});
