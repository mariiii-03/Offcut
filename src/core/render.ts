/**
 * Shared Canvas 2D renderer for editing, preview and (later) export, plus
 * alpha-mask hit testing via the inverse placement transform.
 * Overlays are drawn only when `overlay` is true, so the same call with
 * overlay=false produces a clean artwork image.
 */
import { getPiece, isLocked, scaledSize, worldToPiece, type Project } from './layout';
import type { Piece, RGBAImage } from './segment';

export interface AlphaMask {
  width: number;
  height: number;
  alpha: Uint8Array;
}

export type PieceImages = Map<string, CanvasImageSource>;

export function alphaMaskFromRGBA(img: RGBAImage): AlphaMask {
  const alpha = new Uint8Array(img.width * img.height);
  for (let p = 0; p < alpha.length; p++) alpha[p] = img.data[p * 4 + 3];
  return { width: img.width, height: img.height, alpha };
}

/** Topmost placed piece whose opaque pixel lies under (x, y), or null. */
export function hitTest(
  project: Project,
  masks: Map<string, AlphaMask>,
  x: number,
  y: number,
  alphaThreshold = 128,
): string | null {
  const ordered = project.placements.slice().sort((a, b) => b.layer - a.layer);
  for (const pl of ordered) {
    const piece = getPiece(project, pl.pieceId);
    const mask = masks.get(pl.pieceId);
    if (!piece || !mask) continue;
    const [px, py] = worldToPiece(project, pl, piece, x, y);
    const ix = Math.floor((px / piece.width) * mask.width);
    const iy = Math.floor((py / piece.height) * mask.height);
    if (ix < 0 || iy < 0 || ix >= mask.width || iy >= mask.height) continue;
    if (mask.alpha[iy * mask.width + ix] >= alphaThreshold) return pl.pieceId;
  }
  return null;
}

/**
 * IDs of placed pieces with no visible opaque pixel (sampled on a grid in
 * artboard space). Layering is allowed; this only drives a warning.
 */
export function findObscured(project: Project, masks: Map<string, AlphaMask>, stride = 3): string[] {
  const visible = new Set<string>();
  for (let y = stride / 2; y < project.canvasHeight; y += stride) {
    for (let x = stride / 2; x < project.canvasWidth; x += stride) {
      const id = hitTest(project, masks, x, y);
      if (id) visible.add(id);
    }
  }
  return project.placements.map((p) => p.pieceId).filter((id) => !visible.has(id));
}

export function loadPieceImages(pieces: Piece[]): Promise<PieceImages> {
  return Promise.all(
    pieces.map(
      (p) =>
        new Promise<[string, HTMLImageElement]>((resolve, reject) => {
          const img = new Image();
          img.onload = () => resolve([p.id, img]);
          img.onerror = () => reject(new Error(`Could not decode texture for ${p.id}.`));
          img.src = p.png;
        }),
    ),
  ).then((entries) => new Map(entries));
}

export interface RenderOptions {
  /** Fill colour for the artboard; null leaves it transparent. */
  background?: string | null;
  overlay?: boolean;
  selectedId?: string | null;
  /** Output pixels per artboard pixel. */
  pixelScale?: number;
}

export function renderProject(
  ctx: CanvasRenderingContext2D,
  project: Project,
  images: PieceImages,
  opts: RenderOptions = {},
): void {
  const { background = '#ffffff', overlay = false, selectedId = null, pixelScale = 1 } = opts;
  ctx.save();
  ctx.setTransform(pixelScale, 0, 0, pixelScale, 0, 0);
  ctx.clearRect(0, 0, project.canvasWidth, project.canvasHeight);
  if (background) {
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, project.canvasWidth, project.canvasHeight);
  }
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  const ordered = project.placements.slice().sort((a, b) => a.layer - b.layer);
  for (const pl of ordered) {
    const piece = getPiece(project, pl.pieceId);
    const img = images.get(pl.pieceId);
    if (!piece || !img) continue;
    const { w, h } = scaledSize(project, piece);
    ctx.save();
    ctx.translate(pl.cx, pl.cy);
    ctx.rotate((pl.angleDeg * Math.PI) / 180);
    ctx.drawImage(img, -w / 2, -h / 2, w, h);
    ctx.restore();
  }
  // Overlay pass (editing only): drawn after all pieces so marks stay visible.
  if (overlay) {
    const u = 1 / pixelScale; // one output pixel in artboard units
    for (const pl of ordered) {
      const piece = getPiece(project, pl.pieceId);
      if (!piece || !images.get(pl.pieceId)) continue;
      const { w, h } = scaledSize(project, piece);
      const locked = isLocked(project, pl.pieceId);
      if (pl.pieceId !== selectedId && !locked) continue;
      ctx.save();
      ctx.translate(pl.cx, pl.cy);
      ctx.rotate((pl.angleDeg * Math.PI) / 180);
      if (pl.pieceId === selectedId) {
        ctx.lineWidth = 2 * u;
        ctx.strokeStyle = '#8b5cf6';
        ctx.strokeRect(-w / 2, -h / 2, w, h);
      } else {
        ctx.lineWidth = 1.5 * u;
        ctx.strokeStyle = 'rgba(60, 50, 90, 0.7)';
        ctx.setLineDash([6 * u, 4 * u]);
        ctx.strokeRect(-w / 2, -h / 2, w, h);
        ctx.setLineDash([]);
      }
      if (locked) {
        ctx.rotate((-pl.angleDeg * Math.PI) / 180);
        drawLockBadge(ctx, u);
      }
      ctx.restore();
    }
  }
  ctx.restore();
}

export const ARTBOARD_BACKGROUND = '#f3eee4';

function drawLockBadge(ctx: CanvasRenderingContext2D, u: number) {
  ctx.fillStyle = 'rgba(23, 18, 31, 0.82)';
  ctx.beginPath();
  ctx.arc(0, 0, 14 * u, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#ffffff';
  ctx.fillStyle = '#ffffff';
  ctx.lineWidth = 1.8 * u;
  ctx.beginPath();
  ctx.arc(0, -2 * u, 3.6 * u, Math.PI, 0);
  ctx.stroke();
  ctx.fillRect(-5.5 * u, -2 * u, 11 * u, 8 * u);
}
