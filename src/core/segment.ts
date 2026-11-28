/**
 * Foreground extraction for overhead photos of separated paper scraps on a
 * uniform, contrasting, matte background.
 *
 * Pipeline: border-sampled background colour -> RGB-distance threshold ->
 * 3x3 morphological opening -> enclosed-hole fill -> 8-connected components ->
 * noise filtering / rejection rules -> deterministic reading-order IDs ->
 * transparent crops.
 *
 * Pure functions operate on RGBA buffers (testable in Node). Browser helpers at
 * the bottom decode files and encode PNG crops with native canvas APIs.
 */

export interface RGBAImage {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

export interface Bounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Canonical piece contract. Dimensions are in normalized photo pixels. */
export interface Piece {
  id: string;
  png: string;
  width: number;
  height: number;
  sourceBounds: Bounds;
}

export type SegmentErrorCode =
  | 'UNSUPPORTED_FORMAT'
  | 'IMAGE_TOO_SMALL'
  | 'BACKGROUND_NOT_UNIFORM'
  | 'NO_PIECES'
  | 'FOREGROUND_TOO_LARGE'
  | 'PIECE_TOUCHES_EDGE'
  | 'TOO_MANY_PIECES';

export class SegmentError extends Error {
  readonly code: SegmentErrorCode;
  constructor(code: SegmentErrorCode, message: string) {
    super(message);
    this.name = 'SegmentError';
    this.code = code;
  }
}

export interface SegmentOptions {
  /** RGB Euclidean distance threshold. Auto-derived from border noise when omitted. */
  threshold?: number;
  /** Components smaller than this fraction of the image area are discarded as noise. */
  minAreaRatio?: number;
  maxPieces?: number;
  /** Width of the border band sampled for background estimation, as a fraction of the short side. */
  borderRatio?: number;
  /** Pixels eroded from each crop's alpha edge to suppress background halo. */
  edgeErode?: number;
}

export type SegmentWarningCode = 'POSSIBLY_MERGED' | 'LOW_CONTRAST';

export interface SegmentWarning {
  code: SegmentWarningCode;
  pieceId: string;
  message: string;
}

export interface ExtractedComponent {
  id: string;
  /** Tight mask bounds in normalized photo pixels. */
  bounds: Bounds;
  area: number;
  /** area / convex-hull area; low values suggest merged pieces. */
  solidity: number;
  crop: RGBAImage;
}

export interface SegmentResult {
  background: [number, number, number];
  threshold: number;
  /** 95th percentile RGB distance of border samples from the background colour. */
  borderNoise: number;
  components: ExtractedComponent[];
  noiseRemoved: number;
  warnings: SegmentWarning[];
}

const DEFAULTS = {
  minAreaRatio: 0.0008,
  maxPieces: 40,
  borderRatio: 0.02,
  edgeErode: 1,
};

export const MIN_SHORT_SIDE = 300;
export const MAX_BORDER_NOISE = 60;
export const MAX_FOREGROUND_RATIO = 0.6;
export const MERGED_SOLIDITY = 0.6;

// ---------------------------------------------------------------------------
// Background estimation

export function estimateBackground(
  img: RGBAImage,
  borderRatio = DEFAULTS.borderRatio,
): { color: [number, number, number]; noise: number } {
  const { width: w, height: h, data } = img;
  const band = Math.max(2, Math.round(Math.min(w, h) * borderRatio));
  const hist = [new Uint32Array(256), new Uint32Array(256), new Uint32Array(256)];
  const samples: number[] = [];
  const visit = (x: number, y: number) => {
    const i = (y * w + x) * 4;
    hist[0][data[i]]++;
    hist[1][data[i + 1]]++;
    hist[2][data[i + 2]]++;
    samples.push(i);
  };
  for (let y = 0; y < h; y++) {
    const inBandY = y < band || y >= h - band;
    for (let x = 0; x < w; x++) {
      if (inBandY || x < band || x >= w - band) visit(x, y);
    }
  }
  const n = samples.length;
  const median = (hc: Uint32Array) => {
    let acc = 0;
    for (let v = 0; v < 256; v++) {
      acc += hc[v];
      if (acc * 2 >= n) return v;
    }
    return 255;
  };
  const color: [number, number, number] = [median(hist[0]), median(hist[1]), median(hist[2])];
  const dists = new Float32Array(n);
  for (let k = 0; k < n; k++) {
    const i = samples[k];
    dists[k] = Math.hypot(data[i] - color[0], data[i + 1] - color[1], data[i + 2] - color[2]);
  }
  dists.sort();
  const noise = dists[Math.min(n - 1, Math.floor(n * 0.95))];
  return { color, noise };
}

export function autoThreshold(borderNoise: number): number {
  return Math.min(140, Math.max(30, borderNoise * 1.6 + 12));
}

// ---------------------------------------------------------------------------
// Mask operations

export function thresholdMask(
  img: RGBAImage,
  bg: readonly [number, number, number],
  threshold: number,
): Uint8Array {
  const { width: w, height: h, data } = img;
  const out = new Uint8Array(w * h);
  const t2 = threshold * threshold;
  for (let p = 0, i = 0; p < out.length; p++, i += 4) {
    const dr = data[i] - bg[0];
    const dg = data[i + 1] - bg[1];
    const db = data[i + 2] - bg[2];
    out[p] = dr * dr + dg * dg + db * db > t2 ? 1 : 0;
  }
  return out;
}

/** 3x3 erosion; out-of-image pixels count as background. */
export function erode(mask: Uint8Array, w: number, h: number): Uint8Array {
  const out = new Uint8Array(mask.length);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const p = y * w + x;
      if (
        mask[p] &&
        mask[p - 1] && mask[p + 1] &&
        mask[p - w] && mask[p + w] &&
        mask[p - w - 1] && mask[p - w + 1] &&
        mask[p + w - 1] && mask[p + w + 1]
      ) out[p] = 1;
    }
  }
  return out;
}

export function dilate(mask: Uint8Array, w: number, h: number): Uint8Array {
  const out = new Uint8Array(mask.length);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!mask[y * w + x]) continue;
      const y0 = Math.max(0, y - 1), y1 = Math.min(h - 1, y + 1);
      const x0 = Math.max(0, x - 1), x1 = Math.min(w - 1, x + 1);
      for (let yy = y0; yy <= y1; yy++) for (let xx = x0; xx <= x1; xx++) out[yy * w + xx] = 1;
    }
  }
  return out;
}

export function andMask(a: Uint8Array, b: Uint8Array): Uint8Array {
  const out = new Uint8Array(a.length);
  for (let p = 0; p < a.length; p++) out[p] = a[p] & b[p];
  return out;
}

/** Fill background regions (4-connected) that do not reach the image border. */
export function fillHoles(mask: Uint8Array, w: number, h: number): Uint8Array {
  const out = mask.slice();
  const outside = new Uint8Array(mask.length);
  const stack = new Int32Array(mask.length);
  let sp = 0;
  const seed = (p: number) => {
    if (!mask[p] && !outside[p]) {
      outside[p] = 1;
      stack[sp++] = p;
    }
  };
  for (let x = 0; x < w; x++) {
    seed(x);
    seed((h - 1) * w + x);
  }
  for (let y = 0; y < h; y++) {
    seed(y * w);
    seed(y * w + w - 1);
  }
  while (sp > 0) {
    const p = stack[--sp];
    const x = p % w;
    if (x > 0) seed(p - 1);
    if (x < w - 1) seed(p + 1);
    if (p >= w) seed(p - w);
    if (p < w * (h - 1)) seed(p + w);
  }
  for (let p = 0; p < out.length; p++) if (!mask[p] && !outside[p]) out[p] = 1;
  return out;
}

export interface ComponentStats {
  label: number;
  area: number;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  sumX: number;
  sumY: number;
}

/** 8-connected component labelling. Labels start at 1; 0 is background. */
export function labelComponents(
  mask: Uint8Array,
  w: number,
  h: number,
): { labels: Int32Array; stats: ComponentStats[] } {
  const labels = new Int32Array(mask.length);
  const stack = new Int32Array(mask.length);
  const stats: ComponentStats[] = [];
  let next = 1;
  for (let start = 0; start < mask.length; start++) {
    if (!mask[start] || labels[start]) continue;
    const s: ComponentStats = {
      label: next, area: 0, minX: w, minY: h, maxX: -1, maxY: -1, sumX: 0, sumY: 0,
    };
    let sp = 0;
    labels[start] = next;
    stack[sp++] = start;
    while (sp > 0) {
      const p = stack[--sp];
      const x = p % w;
      const y = (p - x) / w;
      s.area++;
      s.sumX += x;
      s.sumY += y;
      if (x < s.minX) s.minX = x;
      if (x > s.maxX) s.maxX = x;
      if (y < s.minY) s.minY = y;
      if (y > s.maxY) s.maxY = y;
      for (let dy = -1; dy <= 1; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= h) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          if (xx < 0 || xx >= w) continue;
          const q = yy * w + xx;
          if (mask[q] && !labels[q]) {
            labels[q] = next;
            stack[sp++] = q;
          }
        }
      }
    }
    stats.push(s);
    next++;
  }
  return { labels, stats };
}

// ---------------------------------------------------------------------------
// Geometry helpers

type Pt = [number, number];

function cross(o: Pt, a: Pt, b: Pt): number {
  return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
}

export function convexHullArea(points: Pt[]): number {
  if (points.length < 3) return 0;
  const pts = points.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const lower: Pt[] = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper: Pt[] = [];
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
    upper.push(p);
  }
  const hull = lower.slice(0, -1).concat(upper.slice(0, -1));
  let a = 0;
  for (let i = 0; i < hull.length; i++) {
    const p = hull[i];
    const q = hull[(i + 1) % hull.length];
    a += p[0] * q[1] - q[0] * p[1];
  }
  return Math.abs(a) / 2;
}

function componentSolidity(labels: Int32Array, w: number, s: ComponentStats): number {
  const pts: Pt[] = [];
  for (let y = s.minY; y <= s.maxY; y++) {
    let lo = -1, hi = -1;
    const row = y * w;
    for (let x = s.minX; x <= s.maxX; x++) {
      if (labels[row + x] === s.label) {
        if (lo < 0) lo = x;
        hi = x;
      }
    }
    if (lo < 0) continue;
    pts.push([lo, y], [lo, y + 1], [hi + 1, y], [hi + 1, y + 1]);
  }
  const hull = convexHullArea(pts);
  return hull > 0 ? Math.min(1, s.area / hull) : 0;
}

/**
 * Deterministic reading order: group by centroid rows (tolerance = half the
 * median piece height), then left to right.
 */
export function readingOrder<T extends { cx: number; cy: number; h: number }>(items: T[]): T[] {
  if (items.length === 0) return [];
  const heights = items.map((i) => i.h).sort((a, b) => a - b);
  const tol = heights[Math.floor(heights.length / 2)] / 2;
  const byY = items.slice().sort((a, b) => a.cy - b.cy || a.cx - b.cx);
  const rows: T[][] = [];
  let rowStart = -Infinity;
  for (const it of byY) {
    if (it.cy - rowStart > tol) {
      rows.push([]);
      rowStart = it.cy;
    }
    rows[rows.length - 1].push(it);
  }
  return rows.flatMap((r) => r.sort((a, b) => a.cx - b.cx || a.cy - b.cy));
}

export function pieceId(index: number): string {
  return `P${String(index + 1).padStart(2, '0')}`;
}

// ---------------------------------------------------------------------------
// Main entry

export function segmentImage(img: RGBAImage, options: SegmentOptions = {}): SegmentResult {
  const opts = { ...DEFAULTS, ...options };
  const { width: w, height: h, data } = img;
  if (Math.min(w, h) < MIN_SHORT_SIDE) {
    throw new SegmentError(
      'IMAGE_TOO_SMALL',
      `Photo is ${w}×${h}px. Use at least ${MIN_SHORT_SIDE}px on the short side.`,
    );
  }

  const { color: bg, noise } = estimateBackground(img, opts.borderRatio);
  if (noise > MAX_BORDER_NOISE && options.threshold === undefined) {
    throw new SegmentError(
      'BACKGROUND_NOT_UNIFORM',
      'The photo border is not a uniform background (shadows, texture, or a piece at the edge). ' +
        'Retake on a plain matte surface with a clear margin around every piece.',
    );
  }
  const threshold = options.threshold ?? autoThreshold(noise);

  const raw = thresholdMask(img, bg, threshold);
  // Opening cuts 1–2px threads and specks; two geodesic steps restore sharp
  // tips the opening shaved off without re-joining cut threads.
  let mask = dilate(erode(raw, w, h), w, h);
  for (let k = 0; k < 2; k++) mask = andMask(dilate(mask, w, h), raw);
  mask = fillHoles(mask, w, h);

  const { labels, stats } = labelComponents(mask, w, h);
  const total = w * h;
  const minArea = Math.max(16, Math.round(total * opts.minAreaRatio));
  const kept = stats.filter((s) => s.area >= minArea);
  const noiseRemoved = stats.length - kept.length;

  if (kept.length === 0) {
    throw new SegmentError(
      'NO_PIECES',
      'No paper pieces were found. Increase contrast between the scraps and the background.',
    );
  }
  const fgArea = kept.reduce((a, s) => a + s.area, 0);
  if (fgArea > total * MAX_FOREGROUND_RATIO) {
    throw new SegmentError(
      'FOREGROUND_TOO_LARGE',
      'Most of the photo was detected as paper. Use a background that contrasts with every scrap.',
    );
  }
  const edge = kept.find((s) => s.minX === 0 || s.minY === 0 || s.maxX === w - 1 || s.maxY === h - 1);
  if (edge) {
    throw new SegmentError(
      'PIECE_TOUCHES_EDGE',
      'A piece touches the photo edge and would be cut off. Retake with a margin around every piece.',
    );
  }
  if (kept.length > opts.maxPieces) {
    throw new SegmentError(
      'TOO_MANY_PIECES',
      `Detected ${kept.length} regions (max ${opts.maxPieces}). The background is likely textured or unevenly lit.`,
    );
  }

  const ordered = readingOrder(
    kept.map((s) => ({ s, cx: s.sumX / s.area, cy: s.sumY / s.area, h: s.maxY - s.minY + 1 })),
  );

  const warnings: SegmentWarning[] = [];
  const components: ExtractedComponent[] = ordered.map(({ s }, idx) => {
    const id = pieceId(idx);
    const bw = s.maxX - s.minX + 1;
    const bh = s.maxY - s.minY + 1;
    let local: Uint8Array = new Uint8Array(bw * bh);
    let near = 0;
    const nearLimit = threshold * 1.5;
    for (let y = 0; y < bh; y++) {
      for (let x = 0; x < bw; x++) {
        const p = (s.minY + y) * w + (s.minX + x);
        if (labels[p] !== s.label) continue;
        local[y * bw + x] = 1;
        const i = p * 4;
        const d = Math.hypot(data[i] - bg[0], data[i + 1] - bg[1], data[i + 2] - bg[2]);
        if (d < nearLimit) near++;
      }
    }
    for (let k = 0; k < opts.edgeErode; k++) {
      const eroded = erodeLocal(local, bw, bh);
      if (eroded.some((v) => v)) local = eroded;
    }
    const crop = new Uint8ClampedArray(bw * bh * 4);
    for (let y = 0; y < bh; y++) {
      for (let x = 0; x < bw; x++) {
        const lp = y * bw + x;
        if (!local[lp]) continue;
        const i = ((s.minY + y) * w + (s.minX + x)) * 4;
        const o = lp * 4;
        crop[o] = data[i];
        crop[o + 1] = data[i + 1];
        crop[o + 2] = data[i + 2];
        crop[o + 3] = 255;
      }
    }
    const solidity = componentSolidity(labels, w, s);
    if (solidity < MERGED_SOLIDITY) {
      warnings.push({
        code: 'POSSIBLY_MERGED',
        pieceId: id,
        message: `${id} has an irregular outline (solidity ${solidity.toFixed(2)}); it may be two touching pieces.`,
      });
    }
    if (near / s.area > 0.4) {
      warnings.push({
        code: 'LOW_CONTRAST',
        pieceId: id,
        message: `${id} is close to the background colour; its outline may be inaccurate.`,
      });
    }
    return {
      id,
      bounds: { x: s.minX, y: s.minY, width: bw, height: bh },
      area: s.area,
      solidity,
      crop: { width: bw, height: bh, data: crop },
    };
  });

  return { background: bg, threshold, borderNoise: noise, components, noiseRemoved, warnings };
}

/** Erosion inside a crop where out-of-crop pixels are background. */
function erodeLocal(mask: Uint8Array, w: number, h: number): Uint8Array {
  const out = new Uint8Array(mask.length);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = y * w + x;
      if (!mask[p]) continue;
      let keep = true;
      for (let dy = -1; dy <= 1 && keep; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx, yy = y + dy;
          if (xx < 0 || yy < 0 || xx >= w || yy >= h || !mask[yy * w + xx]) {
            keep = false;
            break;
          }
        }
      }
      if (keep) out[p] = 1;
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Browser helpers (native decode / PNG encode)

/** Longest side after normalization. The photo is normalized once per import. */
export const NORMALIZED_MAX_SIDE = 2000;

export function normalizedSize(w: number, h: number, maxSide = NORMALIZED_MAX_SIDE) {
  const scale = Math.min(1, maxSide / Math.max(w, h));
  return { width: Math.round(w * scale), height: Math.round(h * scale), scale };
}

export async function decodePhoto(file: Blob): Promise<RGBAImage> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    throw new SegmentError(
      'UNSUPPORTED_FORMAT',
      'This file could not be decoded. Use a JPEG, PNG or WebP photo (HEIC is not supported by most browsers).',
    );
  }
  const { width, height } = normalizedSize(bitmap.width, bitmap.height);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();
  const id = ctx.getImageData(0, 0, width, height);
  return { width, height, data: id.data };
}

export function encodePng(img: RGBAImage): string {
  const canvas = document.createElement('canvas');
  canvas.width = img.width;
  canvas.height = img.height;
  canvas.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(img.data), img.width, img.height), 0, 0);
  return canvas.toDataURL('image/png');
}

export function toPieces(result: SegmentResult): Piece[] {
  return result.components.map((c) => ({
    id: c.id,
    png: encodePng(c.crop),
    width: c.bounds.width,
    height: c.bounds.height,
    sourceBounds: { ...c.bounds },
  }));
}
