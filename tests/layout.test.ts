import { describe, expect, it } from 'vitest';
import {
  clampCenter,
  commitChange,
  createProject,
  layoutFromSource,
  movePiece,
  placePiece,
  placementBounds,
  pushHistory,
  removePiece,
  rotatePiece,
  rotatedHalfExtents,
  shiftLayer,
  toggleLock,
  undo,
  validateProject,
  worldToPiece,
  type Project,
} from '../src/core/layout';
import { alphaMaskFromRGBA, hitTest, type AlphaMask } from '../src/core/render';
import type { Piece } from '../src/core/segment';

// Synthetic inventory (not from a real photo).
const piece = (id: string, x: number, y: number, width: number, height: number): Piece => ({
  id, png: '', width, height, sourceBounds: { x, y, width, height },
});
const PIECES = [piece('P01', 100, 100, 200, 100), piece('P02', 500, 120, 100, 300), piece('P03', 200, 400, 80, 80)];

function base(): Project {
  const p = createProject(PIECES, 800, 600, 0.5);
  const r = layoutFromSource(p, 1000, 800);
  if (!r.ok) throw new Error(r.error);
  return r.project;
}
function ok(r: ReturnType<typeof movePiece>): Project {
  if (!r.ok) throw new Error(r.error);
  return r.project;
}
const pl = (p: Project, id: string) => p.placements.find((x) => x.pieceId === id)!;

describe('layout: construction and geometry', () => {
  it('places pieces at their source positions with one shared scale', () => {
    const p = base();
    // ox = (800 - 500)/2 = 150, oy = (600 - 400)/2 = 100
    expect(pl(p, 'P01')).toMatchObject({ cx: 150 + 200 * 0.5, cy: 100 + 150 * 0.5, angleDeg: 0, layer: 1 });
    expect(p.placements.map((x) => x.layer)).toEqual([1, 2, 3]);
  });

  it('preserves relative dimensions through scaling and rotation', () => {
    const p = base();
    const b1 = placementBounds(p, pl(p, 'P01'), PIECES[0]);
    const b2 = placementBounds(p, pl(p, 'P02'), PIECES[1]);
    expect((b1.maxX - b1.minX) / (b2.maxY - b2.minY)).toBeCloseTo(200 / 300, 9);
    const r = ok(rotatePiece(p, 'P01', 6)); // 90°
    const rb = placementBounds(r, pl(r, 'P01'), PIECES[0]);
    expect(rb.maxX - rb.minX).toBeCloseTo(50, 9);
    expect(rb.maxY - rb.minY).toBeCloseTo(100, 9);
  });

  it('computes rotated extents', () => {
    const { hx, hy } = rotatedHalfExtents(100, 50, 45);
    expect(hx).toBeCloseTo(hy, 9);
    expect(hx).toBeCloseTo((150 * Math.SQRT1_2) / 2, 9);
  });

  it('maps world points to piece pixels through the inverse transform (clockwise)', () => {
    const p = ok(rotatePiece(base(), 'P01', 6)); // 90° cw
    const a = pl(p, 'P01');
    // Piece's top-right corner (200, 0) rotates cw to world bottom-right of centre.
    const [px, py] = worldToPiece(p, a, PIECES[0], a.cx + 25, a.cy + 50);
    expect(px).toBeCloseTo(200, 6);
    expect(py).toBeCloseTo(0, 6);
  });
});

describe('layout: edits and validation', () => {
  it('moves and rotates in 15° steps, normalising angles', () => {
    let p = ok(movePiece(base(), 'P03', 400, 300));
    expect(pl(p, 'P03')).toMatchObject({ cx: 400, cy: 300 });
    p = ok(rotatePiece(p, 'P03', -1));
    expect(pl(p, 'P03').angleDeg).toBe(345);
    p = ok(rotatePiece(p, 'P03', 1));
    expect(pl(p, 'P03').angleDeg).toBe(0);
  });

  it('rejects out-of-bounds moves and rotations', () => {
    const p = base();
    expect(movePiece(p, 'P01', 10, 300).ok).toBe(false);
    const edge = ok(movePiece(p, 'P02', 760, 300)); // 50 wide, 150 tall
    expect(rotatePiece(edge, 'P02', 6).ok).toBe(false);
  });

  it('clamps drag targets inside the artboard', () => {
    expect(clampCenter(base(), 'P01', -500, 9999)).toEqual({ cx: 50, cy: 575 });
  });

  it('rejects unknown IDs, duplicate IDs/layers, non-finite values and off-step angles', () => {
    const p = base();
    const bad = (mut: (p: Project) => Project) => validateProject(mut(structuredClone(p))).length > 0;
    expect(bad((q) => ({ ...q, placements: [...q.placements, { ...q.placements[0], pieceId: 'P99', layer: 9 }] }))).toBe(true);
    expect(bad((q) => ({ ...q, placements: [...q.placements, { ...q.placements[0], layer: 9 }] }))).toBe(true);
    expect(bad((q) => { q.placements[1].layer = q.placements[0].layer; return q; })).toBe(true);
    expect(bad((q) => { q.placements[0].cx = NaN; return q; })).toBe(true);
    expect(bad((q) => { q.placements[0].cy = Infinity; return q; })).toBe(true);
    expect(bad((q) => { q.placements[0].angleDeg = 10; return q; })).toBe(true);
    expect(bad((q) => { q.placements[0].layer = 1.5; return q; })).toBe(true);
    expect(bad((q) => ({ ...q, sharedScale: 0 }))).toBe(true);
    expect(bad((q) => ({ ...q, lockedIds: ['P99'] }))).toBe(true);
    expect(validateProject(p)).toEqual([]);
  });

  it('reorders layers by swapping with the neighbour', () => {
    let p = ok(shiftLayer(base(), 'P01', 1));
    expect([pl(p, 'P01').layer, pl(p, 'P02').layer]).toEqual([2, 1]);
    expect(shiftLayer(p, 'P02', -1).ok).toBe(false); // already at back
    p = ok(shiftLayer(p, 'P01', 1));
    expect(pl(p, 'P01').layer).toBe(3);
  });

  it('removes and re-places pieces on top without duplication', () => {
    let p = ok(removePiece(base(), 'P01'));
    expect(p.placements).toHaveLength(2);
    expect(placePiece(p, 'P02').ok).toBe(false);
    p = ok(placePiece(p, 'P01'));
    expect(pl(p, 'P01')).toMatchObject({ cx: 400, cy: 300, angleDeg: 0, layer: 4 });
  });
});

describe('layout: locks', () => {
  it('blocks every edit to a locked piece', () => {
    const p = ok(toggleLock(base(), 'P02'));
    expect(movePiece(p, 'P02', 400, 300).ok).toBe(false);
    expect(rotatePiece(p, 'P02', 1).ok).toBe(false);
    expect(shiftLayer(p, 'P02', 1).ok).toBe(false);
    expect(removePiece(p, 'P02').ok).toBe(false);
    expect(shiftLayer(p, 'P01', 1).ok).toBe(false); // cannot swap with locked neighbour
    expect(ok(movePiece(p, 'P01', 300, 300)).lockedIds).toEqual(['P02']);
  });

  it('commitChange rejects any proposal that alters or drops a lock', () => {
    const p = ok(toggleLock(base(), 'P02'));
    const moved = { ...p, placements: p.placements.map((x) => (x.pieceId === 'P02' ? { ...x, cx: x.cx + 1 } : x)) };
    const relayered = { ...p, placements: p.placements.map((x) => (x.pieceId === 'P02' ? { ...x, layer: 7 } : x)) };
    const dropped = { ...p, placements: p.placements.filter((x) => x.pieceId !== 'P02'), lockedIds: [] };
    const unlocked = { ...p, lockedIds: [] };
    for (const n of [moved, relayered, dropped, unlocked]) expect(commitChange(p, n).ok).toBe(false);
  });

  it('unlocks explicitly and then allows edits', () => {
    let p = ok(toggleLock(base(), 'P02'));
    p = ok(toggleLock(p, 'P02'));
    expect(p.lockedIds).toEqual([]);
    expect(movePiece(p, 'P02', 400, 300).ok).toBe(true);
  });
});

describe('undo', () => {
  it('restores the previous snapshot', () => {
    const p0 = base();
    let h = { past: [] as Project[], present: p0 };
    h = pushHistory(h, ok(movePiece(p0, 'P03', 400, 300)));
    h = pushHistory(h, ok(rotatePiece(h.present, 'P03', 2)));
    h = undo(h);
    expect(pl(h.present, 'P03')).toMatchObject({ cx: 400, cy: 300, angleDeg: 0 });
    h = undo(undo(h));
    expect(h.present).toBe(p0);
  });
});

describe('alpha-aware hit testing', () => {
  // Synthetic L-shaped mask: only the left 25% column and bottom 25% row are opaque.
  function lMask(w: number, h: number): AlphaMask {
    const data = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      if (x < w / 4 || y >= (h * 3) / 4) data[(y * w + x) * 4 + 3] = 255;
    }
    return alphaMaskFromRGBA({ width: w, height: h, data });
  }

  it('ignores transparent pixels and picks the topmost opaque piece', () => {
    let p = base();
    p = ok(movePiece(p, 'P02', 100, 300)); // out of the way
    p = ok(movePiece(p, 'P03', 400, 300)); // 40x40 on screen (380..420), layer 3
    p = ok(movePiece(p, 'P01', 430, 300)); // 100x50 on screen (380..480, 275..325), layer 1
    const masks = new Map([['P01', lMask(200, 100)], ['P02', lMask(100, 300)], ['P03', lMask(80, 80)]]);
    expect(hitTest(p, masks, 400, 290)).toBe('P01'); // transparent in P03 -> falls through to P01
    expect(hitTest(p, masks, 382, 300)).toBe('P03'); // P03 left column (opaque, on top)
    expect(hitTest(p, masks, 440, 285)).toBe(null); // P01 transparent region
    expect(hitTest(p, masks, 440, 320)).toBe('P01'); // P01 bottom row
  });

  it('follows rotation', () => {
    let p = ok(movePiece(base(), 'P03', 400, 300));
    const masks = new Map([['P03', lMask(80, 80)]]);
    // Unrotated: opaque left column near x=382, transparent top-right near (415, 285).
    expect(hitTest(p, masks, 415, 285)).toBe(null);
    p = ok(rotatePiece(p, 'P03', 6)); // 90° cw: left column becomes top row
    expect(hitTest(p, masks, 415, 283)).toBe('P03');
    expect(hitTest(p, masks, 415, 315)).toBe(null);
  });
});
