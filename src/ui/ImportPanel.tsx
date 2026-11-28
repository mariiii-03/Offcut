import { useCallback, useEffect, useRef, useState } from 'react';
import {
  SegmentError,
  decodePhoto,
  segmentImage,
  toPieces,
  type Piece,
  type RGBAImage,
  type SegmentResult,
} from '../core/segment';
import { Icon } from './icons';

export interface ImportOutcome {
  fileName: string;
  photo: RGBAImage;
  result: SegmentResult;
  pieces: Piece[];
}

export interface Importer {
  busy: boolean;
  error: string | null;
  outcome: ImportOutcome | null;
  handleFile: (file: Blob, name: string) => Promise<void>;
}

/** Decode -> segment -> crops. A failed import never replaces the last successful one. */
export function useImporter(onImported: (o: ImportOutcome) => void, fixtureUrl?: string): Importer {
  const [outcome, setOutcome] = useState<ImportOutcome | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const fixtureLoaded = useRef(false);
  const cb = useRef(onImported);
  cb.current = onImported;

  const handleFile = useCallback(async (file: Blob, name: string) => {
    setBusy(true);
    setError(null);
    try {
      const photo = await decodePhoto(file);
      const result = segmentImage(photo);
      const o = { fileName: name, photo, result, pieces: toPieces(result) };
      setOutcome(o);
      cb.current(o);
    } catch (e) {
      setError(e instanceof SegmentError ? `${e.code}: ${e.message}` : `Extraction failed: ${String(e)}`);
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    if (!fixtureUrl || fixtureLoaded.current) return;
    fixtureLoaded.current = true;
    fetch(fixtureUrl)
      .then((r) => (r.ok ? r.blob() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((b) => handleFile(b, fixtureUrl.split('/').pop() ?? 'fixture'))
      .catch((e) => setError(`Could not load fixture: ${String(e)}`));
  }, [fixtureUrl, handleFile]);

  return { busy, error, outcome, handleFile };
}

export function ImportButton({ importer, primary = false }: { importer: Importer; primary?: boolean }) {
  return (
    <label className={`btn file-btn${primary ? ' primary' : ''}`} aria-disabled={importer.busy}>
      <Icon.upload />
      {importer.busy ? 'Extracting…' : 'Import photo'}
      <input
        type="file"
        aria-label="Import photo"
        accept="image/jpeg,image/png,image/webp"
        disabled={importer.busy}
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void importer.handleFile(f, f.name);
          e.target.value = '';
        }}
      />
    </label>
  );
}

/** Sidebar: source photo with detected bounds, extraction stats, warnings and import errors. */
export function ExtractionSummary({ importer }: { importer: Importer }) {
  const { outcome, error } = importer;
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const cv = canvasRef.current;
    if (!cv || !outcome) return;
    const { photo, result } = outcome;
    cv.width = photo.width;
    cv.height = photo.height;
    const ctx = cv.getContext('2d')!;
    ctx.putImageData(new ImageData(new Uint8ClampedArray(photo.data), photo.width, photo.height), 0, 0);
    ctx.lineWidth = Math.max(3, photo.width / 250);
    ctx.font = `bold ${Math.max(18, photo.width / 30)}px sans-serif`;
    ctx.strokeStyle = ctx.fillStyle = '#a78bfa';
    for (const c of result.components) {
      const { x, y, width, height } = c.bounds;
      ctx.strokeRect(x, y, width, height);
      ctx.fillText(c.id, x, Math.max(20, y - 6));
    }
  }, [outcome]);

  return (
    <>
      {error && (
        <p role="alert" className="note error">
          {error} {outcome ? 'The previous import and artwork are unchanged.' : ''}
        </p>
      )}
      {outcome && (
        <section className="side-section" aria-label="Extraction">
          <h3>Source photo</h3>
          <canvas ref={canvasRef} className="source-preview" aria-label="Source photo with detected piece bounds" />
          <dl data-testid="extraction-summary">
            <dt>File</dt>
            <dd title={outcome.fileName}>{outcome.fileName}</dd>
            <dt>Pieces</dt>
            <dd>{outcome.pieces.length}</dd>
            <dt>Photo</dt>
            <dd>
              {outcome.photo.width}×{outcome.photo.height}
            </dd>
            <dt>Background</dt>
            <dd>rgb({outcome.result.background.join(', ')})</dd>
            <dt>Threshold</dt>
            <dd>{outcome.result.threshold.toFixed(1)}</dd>
            <dt>Noise removed</dt>
            <dd>{outcome.result.noiseRemoved}</dd>
          </dl>
          {outcome.result.warnings.map((w) => (
            <p key={w.pieceId + w.code} role="status" className="note warn">
              {w.message} Retake if pieces merged.
            </p>
          ))}
        </section>
      )}
    </>
  );
}

export function WorkflowSteps({ imported, editing, exported }: { imported: boolean; editing: boolean; exported: boolean }) {
  const steps = [
    { label: 'Import Photo', done: imported, active: !imported },
    { label: 'Extract Pieces', done: imported, active: false },
    { label: 'Creative Studio', done: false, active: editing && !exported },
    { label: 'Export', done: exported, active: false },
  ];
  return (
    <ol className="steps" aria-label="Workflow">
      {steps.map((s, i) => (
        <li key={s.label} className={`step${s.done ? ' done' : ''}${s.active ? ' active' : ''}`} aria-current={s.active ? 'step' : undefined}>
          <span className="num">{i + 1}</span>
          {s.label}
          {s.done && (
            <span className="check" aria-label="done">
              <Icon.check />
            </span>
          )}
        </li>
      ))}
    </ol>
  );
}
