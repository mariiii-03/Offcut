import { useEffect, useRef, useState } from 'react';
import {
  SegmentError,
  decodePhoto,
  segmentImage,
  toPieces,
  type Piece,
  type RGBAImage,
  type SegmentResult,
} from '../core/segment';

export interface ImportOutcome {
  photo: RGBAImage;
  result: SegmentResult;
  pieces: Piece[];
}

const checker: React.CSSProperties = {
  backgroundImage: 'conic-gradient(#ccc 25%, #fff 0 50%, #ccc 0 75%, #fff 0)',
  backgroundSize: '12px 12px',
};

export function ImportPanel({ onImported }: { onImported?: (o: ImportOutcome) => void }) {
  const [outcome, setOutcome] = useState<ImportOutcome | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  async function handleFile(file: File) {
    setBusy(true);
    setError(null);
    try {
      const photo = await decodePhoto(file);
      const result = segmentImage(photo);
      const pieces = toPieces(result);
      const o = { photo, result, pieces };
      setOutcome(o);
      onImported?.(o);
    } catch (e) {
      setOutcome(null);
      setError(e instanceof SegmentError ? `${e.code}: ${e.message}` : `Extraction failed: ${String(e)}`);
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    const cv = canvasRef.current;
    if (!cv || !outcome) return;
    const { photo, result } = outcome;
    cv.width = photo.width;
    cv.height = photo.height;
    const ctx = cv.getContext('2d')!;
    ctx.putImageData(new ImageData(new Uint8ClampedArray(photo.data), photo.width, photo.height), 0, 0);
    ctx.lineWidth = Math.max(2, photo.width / 400);
    ctx.font = `${Math.max(14, photo.width / 60)}px sans-serif`;
    for (const c of result.components) {
      const { x, y, width, height } = c.bounds;
      ctx.strokeStyle = '#00e0ff';
      ctx.strokeRect(x, y, width, height);
      ctx.fillStyle = '#00e0ff';
      ctx.fillText(c.id, x, y - 4);
    }
  }, [outcome]);

  return (
    <section>
      <label>
        Photo:{' '}
        <input
          type="file"
          accept="image/jpeg,image/png,image/webp"
          disabled={busy}
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void handleFile(f);
          }}
        />
      </label>
      {busy && <p>Extracting…</p>}
      {error && <p role="alert" style={{ color: '#b00020' }}>{error}</p>}
      {outcome && (
        <>
          <p>
            {outcome.pieces.length} pieces · photo {outcome.photo.width}×{outcome.photo.height}px · background rgb(
            {outcome.result.background.join(', ')}) · threshold {outcome.result.threshold.toFixed(1)} · noise regions removed{' '}
            {outcome.result.noiseRemoved}
          </p>
          {outcome.result.warnings.map((w) => (
            <p key={w.pieceId + w.code} role="status" style={{ color: '#8a5a00' }}>
              {w.message} Retake if pieces merged.
            </p>
          ))}
          <canvas ref={canvasRef} style={{ maxWidth: '100%', maxHeight: '50vh', border: '1px solid #999' }} />
          <ul style={{ display: 'flex', flexWrap: 'wrap', gap: 8, listStyle: 'none', padding: 0 }}>
            {outcome.pieces.map((p) => (
              <li key={p.id} style={{ textAlign: 'center' }}>
                <img src={p.png} alt={`Piece ${p.id}`} style={{ ...checker, maxWidth: 120, maxHeight: 120 }} />
                <div>
                  {p.id} · {p.width}×{p.height}
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
