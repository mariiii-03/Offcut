/**
 * Clean artwork PNG and numbered physical assembly guide, both drawn with the
 * shared renderer. Sizes are relative (photo coordinates); no calibrated
 * real-world measurement is claimed.
 */
import { getPiece, scaledSize, type Project } from './layout';
import { ARTBOARD_BACKGROUND, renderProject, type PieceImages } from './render';

export const MAX_EXPORT_SIDE = 8192;

export interface GuideStep {
  step: number;
  pieceId: string;
  layer: number;
  angleDeg: number;
  /** Centre as a percentage of artboard width / height. */
  xPct: number;
  yPct: number;
  /** Piece size as a percentage of artboard width (unrotated). */
  widthPct: number;
  heightPct: number;
}

/** Bottom-to-top placement order: step 1 goes down first. */
export function guideSteps(project: Project): GuideStep[] {
  return project.placements
    .slice()
    .sort((a, b) => a.layer - b.layer)
    .map((pl, i) => {
      const piece = getPiece(project, pl.pieceId)!;
      const { w, h } = scaledSize(project, piece);
      return {
        step: i + 1,
        pieceId: pl.pieceId,
        layer: pl.layer,
        angleDeg: pl.angleDeg,
        xPct: (pl.cx / project.canvasWidth) * 100,
        yPct: (pl.cy / project.canvasHeight) * 100,
        widthPct: (w / project.canvasWidth) * 100,
        heightPct: (h / project.canvasWidth) * 100,
      };
    });
}

/** Output pixels per artboard pixel so pieces render at their native photo resolution (capped). */
export function exportPixelScale(project: Project): number {
  const native = 1 / project.sharedScale;
  const cap = MAX_EXPORT_SIDE / Math.max(project.canvasWidth, project.canvasHeight);
  return Math.max(1, Math.min(native, cap));
}

export class ExportError extends Error {}

function toBlob(cv: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) =>
    cv.toBlob((b) => (b ? resolve(b) : reject(new ExportError('The browser could not encode the PNG.'))), 'image/png'),
  );
}

function assertExportable(project: Project, images: PieceImages) {
  if (project.placements.length === 0) throw new ExportError('The artboard is empty. Place at least one piece first.');
  const missing = project.placements.filter((p) => !images.has(p.pieceId)).map((p) => p.pieceId);
  if (missing.length) throw new ExportError(`Textures not loaded for ${missing.join(', ')}.`);
}

export async function exportArtworkPng(project: Project, images: PieceImages): Promise<Blob> {
  assertExportable(project, images);
  const k = exportPixelScale(project);
  const cv = document.createElement('canvas');
  cv.width = Math.round(project.canvasWidth * k);
  cv.height = Math.round(project.canvasHeight * k);
  const ctx = cv.getContext('2d');
  if (!ctx) throw new ExportError('Canvas 2D is unavailable.');
  renderProject(ctx, project, images, { overlay: false, background: ARTBOARD_BACKGROUND, pixelScale: k });
  return toBlob(cv);
}

export async function exportGuidePng(project: Project, images: PieceImages): Promise<Blob> {
  assertExportable(project, images);
  const steps = guideSteps(project);
  const W = 1240; // ~A4 width at 150 dpi
  const pad = 40;
  const artW = W - pad * 2;
  const k = artW / project.canvasWidth;
  const artH = project.canvasHeight * k;
  const rowH = 120;
  const headerH = 90;
  const H = Math.ceil(headerH + artH + 40 + 40 + steps.length * rowH + 90);
  const cv = document.createElement('canvas');
  cv.width = W;
  cv.height = H;
  const ctx = cv.getContext('2d');
  if (!ctx) throw new ExportError('Canvas 2D is unavailable.');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = '#000';
  ctx.font = 'bold 28px sans-serif';
  ctx.textBaseline = 'top';
  ctx.fillText('OFFCUT assembly guide', pad, pad - 10);
  ctx.font = '16px sans-serif';
  ctx.fillText(
    `${steps.length} pieces · place in numbered order (1 = bottom layer) · angles are clockwise`,
    pad,
    pad + 28,
  );

  // Artwork with numbered markers, from the shared renderer.
  const art = document.createElement('canvas');
  art.width = Math.round(artW);
  art.height = Math.round(artH);
  renderProject(art.getContext('2d')!, project, images, { overlay: false, background: ARTBOARD_BACKGROUND, pixelScale: k });
  const top = headerH;
  ctx.drawImage(art, pad, top);
  ctx.strokeStyle = '#000';
  ctx.lineWidth = 1;
  ctx.strokeRect(pad + 0.5, top + 0.5, artW - 1, artH - 1);
  for (const s of steps) {
    const pl = project.placements.find((p) => p.pieceId === s.pieceId)!;
    const x = pad + pl.cx * k;
    const y = top + pl.cy * k;
    // Orientation arrow: the piece's original "up" direction after rotation.
    const t = (pl.angleDeg * Math.PI) / 180;
    ctx.strokeStyle = '#000';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + 34 * Math.sin(t), y - 34 * Math.cos(t));
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(x, y, 15, 0, Math.PI * 2);
    ctx.fillStyle = '#fff';
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#000';
    ctx.font = 'bold 16px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(s.step), x, y + 1);
    ctx.textAlign = 'left';
  }

  // Step table with original (unrotated) thumbnails.
  let y = top + artH + 40;
  ctx.textBaseline = 'top';
  ctx.font = 'bold 16px sans-serif';
  const headers: [string, number][] = [
    ['Step', 0], ['Piece (as photographed)', 70], ['Rotation', 460], ['Centre position', 620], ['Size (rel. to width)', 920],
  ];
  for (const [h, dx] of headers) ctx.fillText(h, pad + dx, y);
  y += 40;
  ctx.font = '16px sans-serif';
  for (const s of steps) {
    const piece = getPiece(project, s.pieceId)!;
    const img = images.get(s.pieceId)!;
    ctx.strokeStyle = '#ddd';
    ctx.strokeRect(pad + 0.5, y - 6.5, W - pad * 2 - 1, rowH - 4);
    ctx.fillStyle = '#000';
    ctx.font = 'bold 22px sans-serif';
    ctx.fillText(String(s.step), pad + 10, y + 30);
    const tk = Math.min(100 / piece.width, 100 / piece.height);
    ctx.drawImage(img, pad + 70, y + (100 - piece.height * tk) / 2 - 2, piece.width * tk, piece.height * tk);
    ctx.font = '16px sans-serif';
    ctx.fillText(s.pieceId, pad + 190, y + 36);
    ctx.fillText(s.angleDeg === 0 ? 'none (0°)' : `${s.angleDeg}° clockwise`, pad + 460, y + 36);
    ctx.fillText(`${s.xPct.toFixed(1)}% from left, ${s.yPct.toFixed(1)}% from top`, pad + 620, y + 36);
    ctx.fillText(`${s.widthPct.toFixed(1)}% × ${s.heightPct.toFixed(1)}%`, pad + 920, y + 36);
    y += rowH;
  }
  ctx.font = '14px sans-serif';
  ctx.fillStyle = '#333';
  ctx.fillText(
    'Sizes and positions are relative to the artboard, from photo coordinates. This is a reference guide, not a calibrated 1:1 template.',
    pad,
    y + 20,
  );
  return toBlob(cv);
}

export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
