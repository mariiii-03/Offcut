/**
 * Canonical scene model, transform math, validation, lock enforcement and undo.
 *
 * Coordinates: artboard pixels, origin top-left, y down. Placements are
 * centre-based; angleDeg is clockwise; layer is a unique integer (higher draws
 * on top). Every piece is drawn at piece size × sharedScale. There is no
 * per-piece scale, reflection, recolouring or duplication.
 *
 * All edits go through commitChange(), which rejects invalid projects and any
 * change to a locked placement.
 */
import type { Piece } from './segment';

export interface Placement {
  pieceId: string;
  cx: number;
  cy: number;
  angleDeg: number;
  layer: number;
}

export interface Project {
  canvasWidth: number;
  canvasHeight: number;
  sharedScale: number;
  pieces: Piece[];
  placements: Placement[];
  lockedIds: string[];
}

export type Result = { ok: true; project: Project } | { ok: false; error: string };

export const ROTATION_STEP = 15;
const EPS = 1e-6;

// ---------------------------------------------------------------------------
// Construction

export function fitScale(photoW: number, photoH: number, canvasW: number, canvasH: number): number {
  return Math.min(canvasW / photoW, canvasH / photoH);
}

export function createProject(
  pieces: Piece[],
  canvasWidth: number,
  canvasHeight: number,
  sharedScale: number,
): Project {
  return { canvasWidth, canvasHeight, sharedScale, pieces: pieces.slice(), placements: [], lockedIds: [] };
}

/** Place every piece where it lay in the photo (scaled, centred on the artboard). */
export function layoutFromSource(project: Project, photoW: number, photoH: number): Result {
  const s = project.sharedScale;
  const ox = (project.canvasWidth - photoW * s) / 2;
  const oy = (project.canvasHeight - photoH * s) / 2;
  const placements = project.pieces.map((p, i) => ({
    pieceId: p.id,
    cx: ox + (p.sourceBounds.x + p.width / 2) * s,
    cy: oy + (p.sourceBounds.y + p.height / 2) * s,
    angleDeg: 0,
    layer: i + 1,
  }));
  return commitChange(project, { ...project, placements, lockedIds: [] });
}

// ---------------------------------------------------------------------------
// Geometry

export function normalizeAngle(a: number): number {
  const r = ((a % 360) + 360) % 360;
  return r === 0 ? 0 : r;
}

export function getPiece(project: Project, id: string): Piece | undefined {
  return project.pieces.find((p) => p.id === id);
}

export function getPlacement(project: Project, id: string): Placement | undefined {
  return project.placements.find((p) => p.pieceId === id);
}

export function isLocked(project: Project, id: string): boolean {
  return project.lockedIds.includes(id);
}

export function scaledSize(project: Project, piece: Piece): { w: number; h: number } {
  return { w: piece.width * project.sharedScale, h: piece.height * project.sharedScale };
}

/** Half extents of the axis-aligned box around a w×h rectangle rotated by angleDeg. */
export function rotatedHalfExtents(w: number, h: number, angleDeg: number): { hx: number; hy: number } {
  const t = (angleDeg * Math.PI) / 180;
  const c = Math.abs(Math.cos(t));
  const s = Math.abs(Math.sin(t));
  return { hx: (w * c + h * s) / 2, hy: (w * s + h * c) / 2 };
}

export interface Box {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export function placementBounds(project: Project, pl: Placement, piece: Piece): Box {
  const { w, h } = scaledSize(project, piece);
  const { hx, hy } = rotatedHalfExtents(w, h, pl.angleDeg);
  return { minX: pl.cx - hx, minY: pl.cy - hy, maxX: pl.cx + hx, maxY: pl.cy + hy };
}

/** Rotate a world-space offset by +angle (clockwise on a y-down canvas). */
export function rotateVec(x: number, y: number, angleDeg: number): [number, number] {
  const t = (angleDeg * Math.PI) / 180;
  const c = Math.cos(t), s = Math.sin(t);
  return [x * c - y * s, x * s + y * c];
}

/** World point -> piece pixel coordinates (origin at the crop's top-left). */
export function worldToPiece(project: Project, pl: Placement, piece: Piece, x: number, y: number): [number, number] {
  const [lx, ly] = rotateVec(x - pl.cx, y - pl.cy, -pl.angleDeg);
  return [lx / project.sharedScale + piece.width / 2, ly / project.sharedScale + piece.height / 2];
}

/** Nearest centre that keeps the rotated piece fully inside the artboard, or null if it cannot fit. */
export function clampCenter(
  project: Project,
  id: string,
  cx: number,
  cy: number,
  angleDeg?: number,
): { cx: number; cy: number } | null {
  const piece = getPiece(project, id);
  if (!piece) return null;
  const angle = angleDeg ?? getPlacement(project, id)?.angleDeg ?? 0;
  const { w, h } = scaledSize(project, piece);
  const { hx, hy } = rotatedHalfExtents(w, h, angle);
  if (hx * 2 > project.canvasWidth + EPS || hy * 2 > project.canvasHeight + EPS) return null;
  return {
    cx: Math.min(project.canvasWidth - hx, Math.max(hx, cx)),
    cy: Math.min(project.canvasHeight - hy, Math.max(hy, cy)),
  };
}

// ---------------------------------------------------------------------------
// Validation

export function validatePlacement(project: Project, pl: Placement): string[] {
  const errors: string[] = [];
  const id = String(pl?.pieceId);
  const piece = getPiece(project, id);
  if (!piece) return [`Unknown piece ID "${id}".`];
  for (const k of ['cx', 'cy', 'angleDeg', 'layer'] as const) {
    if (typeof pl[k] !== 'number' || !Number.isFinite(pl[k])) errors.push(`${id}: ${k} must be a finite number.`);
  }
  if (errors.length) return errors;
  if (!Number.isInteger(pl.layer)) errors.push(`${id}: layer must be an integer.`);
  if (pl.angleDeg < 0 || pl.angleDeg >= 360) errors.push(`${id}: angle must be in [0, 360).`);
  if (Math.abs(pl.angleDeg / ROTATION_STEP - Math.round(pl.angleDeg / ROTATION_STEP)) > EPS) {
    errors.push(`${id}: angle must be a multiple of ${ROTATION_STEP}°.`);
  }
  const b = placementBounds(project, pl, piece);
  if (b.minX < -EPS || b.minY < -EPS || b.maxX > project.canvasWidth + EPS || b.maxY > project.canvasHeight + EPS) {
    errors.push(`${id}: placement extends outside the artboard.`);
  }
  return errors;
}

export function validateProject(project: Project): string[] {
  const errors: string[] = [];
  for (const k of ['canvasWidth', 'canvasHeight', 'sharedScale'] as const) {
    if (!Number.isFinite(project[k]) || project[k] <= 0) errors.push(`${k} must be a positive finite number.`);
  }
  if (errors.length) return errors;
  const pieceIds = new Set<string>();
  for (const p of project.pieces) {
    if (pieceIds.has(p.id)) errors.push(`Duplicate piece ID "${p.id}" in inventory.`);
    pieceIds.add(p.id);
  }
  const seen = new Set<string>();
  const layers = new Set<number>();
  for (const pl of project.placements) {
    if (seen.has(pl.pieceId)) errors.push(`Duplicate placement for "${pl.pieceId}".`);
    seen.add(pl.pieceId);
    if (layers.has(pl.layer)) errors.push(`Layer ${pl.layer} is used more than once.`);
    layers.add(pl.layer);
    errors.push(...validatePlacement(project, pl));
  }
  const locked = new Set<string>();
  for (const id of project.lockedIds) {
    if (locked.has(id)) errors.push(`"${id}" is locked twice.`);
    locked.add(id);
    if (!seen.has(id)) errors.push(`Locked piece "${id}" is not placed.`);
  }
  return errors;
}

/** Every piece locked in prev must stay locked with an identical transform and layer (except `unlocking`). */
export function validateLocksPreserved(prev: Project, next: Project, unlocking?: string): string[] {
  const errors: string[] = [];
  for (const id of prev.lockedIds) {
    if (id === unlocking) continue;
    const a = getPlacement(prev, id);
    const b = getPlacement(next, id);
    if (!next.lockedIds.includes(id)) errors.push(`Locked piece ${id} was unlocked.`);
    if (!b) errors.push(`Locked piece ${id} is missing.`);
    else if (!a || a.cx !== b.cx || a.cy !== b.cy || a.angleDeg !== b.angleDeg || a.layer !== b.layer) {
      errors.push(`Locked piece ${id} cannot be moved, rotated or re-layered.`);
    }
  }
  return errors;
}

export function commitChange(prev: Project, next: Project, opts: { unlocking?: string } = {}): Result {
  const errors = [...validateProject(next), ...validateLocksPreserved(prev, next, opts.unlocking)];
  return errors.length ? { ok: false, error: errors.join(' ') } : { ok: true, project: next };
}

// ---------------------------------------------------------------------------
// Edit operations (pure; return a validated Result)

function replacePlacement(project: Project, pl: Placement): Project {
  return { ...project, placements: project.placements.map((p) => (p.pieceId === pl.pieceId ? pl : p)) };
}

function lockedError(id: string): Result {
  return { ok: false, error: `${id} is locked. Unlock it to change it.` };
}

export function movePiece(project: Project, id: string, cx: number, cy: number): Result {
  const pl = getPlacement(project, id);
  if (!pl) return { ok: false, error: `${id} is not on the artboard.` };
  if (isLocked(project, id)) return lockedError(id);
  return commitChange(project, replacePlacement(project, { ...pl, cx, cy }));
}

export function rotatePiece(project: Project, id: string, steps: number): Result {
  const pl = getPlacement(project, id);
  if (!pl) return { ok: false, error: `${id} is not on the artboard.` };
  if (isLocked(project, id)) return lockedError(id);
  if (!Number.isInteger(steps)) return { ok: false, error: 'Rotation must be whole 15° steps.' };
  const angleDeg = normalizeAngle(pl.angleDeg + steps * ROTATION_STEP);
  const res = commitChange(project, replacePlacement(project, { ...pl, angleDeg }));
  return res.ok ? res : { ok: false, error: `Cannot rotate ${id} to ${angleDeg}°: it would extend outside the artboard.` };
}

/** Swap layer with the adjacent piece above (dir 1) or below (dir -1). */
export function shiftLayer(project: Project, id: string, dir: 1 | -1): Result {
  const pl = getPlacement(project, id);
  if (!pl) return { ok: false, error: `${id} is not on the artboard.` };
  if (isLocked(project, id)) return lockedError(id);
  const sorted = project.placements.slice().sort((a, b) => a.layer - b.layer);
  const neighbour = sorted[sorted.indexOf(pl) + dir];
  if (!neighbour) return { ok: false, error: `${id} is already at the ${dir > 0 ? 'front' : 'back'}.` };
  if (isLocked(project, neighbour.pieceId)) {
    return { ok: false, error: `${neighbour.pieceId} is locked; unlock it to reorder past it.` };
  }
  const next = replacePlacement(
    replacePlacement(project, { ...pl, layer: neighbour.layer }),
    { ...neighbour, layer: pl.layer },
  );
  return commitChange(project, next);
}

export function placePiece(project: Project, id: string, cx?: number, cy?: number): Result {
  if (!getPiece(project, id)) return { ok: false, error: `Unknown piece ID "${id}".` };
  if (getPlacement(project, id)) return { ok: false, error: `${id} is already on the artboard.` };
  const c = clampCenter(project, id, cx ?? project.canvasWidth / 2, cy ?? project.canvasHeight / 2, 0);
  if (!c) return { ok: false, error: `${id} does not fit on the artboard.` };
  const layer = project.placements.reduce((m, p) => Math.max(m, p.layer), 0) + 1;
  return commitChange(project, {
    ...project,
    placements: [...project.placements, { pieceId: id, cx: c.cx, cy: c.cy, angleDeg: 0, layer }],
  });
}

export function removePiece(project: Project, id: string): Result {
  if (!getPlacement(project, id)) return { ok: false, error: `${id} is not on the artboard.` };
  if (isLocked(project, id)) return lockedError(id);
  return commitChange(project, { ...project, placements: project.placements.filter((p) => p.pieceId !== id) });
}

export function toggleLock(project: Project, id: string): Result {
  if (!getPlacement(project, id)) return { ok: false, error: `Place ${id} on the artboard before locking it.` };
  if (isLocked(project, id)) {
    return commitChange(project, { ...project, lockedIds: project.lockedIds.filter((l) => l !== id) }, { unlocking: id });
  }
  return commitChange(project, { ...project, lockedIds: [...project.lockedIds, id] });
}

// ---------------------------------------------------------------------------
// Undo history. Projects are treated as immutable, so snapshots share pieces.

export interface History {
  past: Project[];
  present: Project;
}

export const HISTORY_LIMIT = 100;

export function pushHistory(h: History, next: Project, base: Project = h.present): History {
  if (next === base) return h;
  return { past: [...h.past, base].slice(-HISTORY_LIMIT), present: next };
}

export function undo(h: History): History {
  if (h.past.length === 0) return h;
  return { past: h.past.slice(0, -1), present: h.past[h.past.length - 1] };
}
