import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  clampCenter,
  getPlacement,
  isLocked,
  movePiece,
  placePiece,
  pushHistory,
  removePiece,
  rotatePiece,
  shiftLayer,
  toggleLock,
  undo,
  type History,
  type Project,
  type Result,
} from '../core/layout';
import { commitChange } from '../core/layout';
import { downloadBlob, exportArtworkPng, exportGuidePng } from '../core/export';
import { hitTest, loadPieceImages, renderProject, type AlphaMask, type PieceImages } from '../core/render';
import { ComposePanel } from './ComposePanel';

const checker: React.CSSProperties = {
  backgroundImage: 'conic-gradient(#ccc 25%, #fff 0 50%, #ccc 0 75%, #fff 0)',
  backgroundSize: '12px 12px',
};

interface Drag {
  id: string;
  pointerId: number;
  dx: number;
  dy: number;
  base: Project;
  moved: boolean;
}

export function Editor({ initial, masks }: { initial: Project; masks: Map<string, AlphaMask> }) {
  const [history, setHistory] = useState<History>({ past: [], present: initial });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [images, setImages] = useState<PieceImages | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const drag = useRef<Drag | null>(null);
  const [composing, setComposing] = useState(false);
  const [exportMsg, setExportMsg] = useState<string | null>(null);
  const project = history.present;

  async function runExport(kind: 'artwork' | 'guide') {
    if (!images) return;
    try {
      const blob = kind === 'artwork' ? await exportArtworkPng(project, images) : await exportGuidePng(project, images);
      downloadBlob(blob, kind === 'artwork' ? 'offcut-artwork.png' : 'offcut-assembly-guide.png');
      setExportMsg(`Exported ${kind === 'artwork' ? 'artwork' : 'assembly guide'} (${Math.round(blob.size / 1024)} KB).`);
      setError(null);
    } catch (e) {
      setExportMsg(null);
      setError(`Export failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  function acceptProposal(next: Project): string | null {
    const r = commitChange(history.present, next);
    if (!r.ok) return r.error;
    setHistory((h) => pushHistory(h, r.project));
    setSelectedId(null);
    return null;
  }

  useEffect(() => {
    let live = true;
    loadPieceImages(initial.pieces).then(
      (m) => live && setImages(m),
      (e) => live && setError(String(e instanceof Error ? e.message : e)),
    );
    return () => {
      live = false;
    };
  }, [initial.pieces]);

  useEffect(() => {
    const cv = canvasRef.current;
    if (!cv || !images) return;
    const dpr = window.devicePixelRatio || 1;
    cv.width = Math.round(project.canvasWidth * dpr);
    cv.height = Math.round(project.canvasHeight * dpr);
    renderProject(cv.getContext('2d')!, project, images, { overlay: true, selectedId, pixelScale: dpr });
  }, [project, images, selectedId]);

  const apply = useCallback(
    (fn: (p: Project) => Result) => {
      if (composing) {
        setError('Editing is paused while a composition is in progress.');
        return;
      }
      const r = fn(history.present);
      if (!r.ok) {
        setError(r.error);
        return;
      }
      setError(null);
      setHistory((h) => pushHistory(h, r.project));
    },
    [history.present, composing],
  );

  function toArtboard(e: React.PointerEvent<HTMLCanvasElement>): [number, number] {
    const rect = e.currentTarget.getBoundingClientRect();
    return [
      ((e.clientX - rect.left) / rect.width) * project.canvasWidth,
      ((e.clientY - rect.top) / rect.height) * project.canvasHeight,
    ];
  }

  function onPointerDown(e: React.PointerEvent<HTMLCanvasElement>) {
    if (e.button !== 0 || drag.current) return;
    const [x, y] = toArtboard(e);
    const id = hitTest(project, masks, x, y);
    setSelectedId(id);
    setError(null);
    if (!id || composing) return;
    if (isLocked(project, id)) {
      setError(`${id} is locked. Unlock it to change it.`);
      return;
    }
    const pl = getPlacement(project, id)!;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { id, pointerId: e.pointerId, dx: pl.cx - x, dy: pl.cy - y, base: project, moved: false };
  }

  function onPointerMove(e: React.PointerEvent<HTMLCanvasElement>) {
    const d = drag.current;
    if (!d || d.pointerId !== e.pointerId) return;
    const [x, y] = toArtboard(e);
    setHistory((h) => {
      const c = clampCenter(h.present, d.id, x + d.dx, y + d.dy);
      if (!c) return h;
      const r = movePiece(h.present, d.id, c.cx, c.cy);
      if (!r.ok) return h;
      d.moved = true;
      return { ...h, present: r.project };
    });
  }

  function endDrag(e: React.PointerEvent<HTMLCanvasElement>) {
    const d = drag.current;
    if (!d || d.pointerId !== e.pointerId) return;
    drag.current = null;
    if (d.moved) setHistory((h) => pushHistory({ ...h }, h.present, d.base));
  }

  const sel = selectedId ? getPlacement(project, selectedId) : undefined;
  const selLocked = !!selectedId && isLocked(project, selectedId);
  const canEdit = !!sel && !selLocked && !composing;

  const onKeyDown = (e: React.KeyboardEvent) => {
    if ((e.target as HTMLElement).tagName === 'INPUT') return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      if (!composing) setHistory(undo);
      return;
    }
    if (!selectedId) return;
    const k = e.key;
    if (k === 'r' || k === 'R') apply((p) => rotatePiece(p, selectedId, e.shiftKey ? -1 : 1));
    else if (k === ']') apply((p) => shiftLayer(p, selectedId, 1));
    else if (k === '[') apply((p) => shiftLayer(p, selectedId, -1));
    else if (k === 'l' || k === 'L') apply((p) => toggleLock(p, selectedId));
    else if (k === 'Delete' || k === 'Backspace') apply((p) => removePiece(p, selectedId));
    else if (k.startsWith('Arrow') && sel) {
      e.preventDefault();
      const step = e.shiftKey ? 10 : 1;
      const dx = k === 'ArrowLeft' ? -step : k === 'ArrowRight' ? step : 0;
      const dy = k === 'ArrowUp' ? -step : k === 'ArrowDown' ? step : 0;
      apply((p) => movePiece(p, selectedId, sel.cx + dx, sel.cy + dy));
    } else return;
    e.preventDefault();
  };

  const status = useMemo(() => {
    if (!sel || !selectedId) return 'No piece selected.';
    return `${selectedId} · centre (${sel.cx.toFixed(1)}, ${sel.cy.toFixed(1)}) · ${sel.angleDeg}° · layer ${sel.layer}${
      selLocked ? ' · locked' : ''
    }`;
  }, [sel, selectedId, selLocked]);

  return (
    <section onKeyDown={onKeyDown}>
      <div role="toolbar" aria-label="Piece controls" style={{ display: 'flex', gap: 6, flexWrap: 'wrap', margin: '8px 0' }}>
        <button disabled={!canEdit} onClick={() => apply((p) => rotatePiece(p, selectedId!, -1))}>⟲ −15°</button>
        <button disabled={!canEdit} onClick={() => apply((p) => rotatePiece(p, selectedId!, 1))}>⟳ +15°</button>
        <button disabled={!canEdit} onClick={() => apply((p) => shiftLayer(p, selectedId!, -1))}>Send backward</button>
        <button disabled={!canEdit} onClick={() => apply((p) => shiftLayer(p, selectedId!, 1))}>Bring forward</button>
        <button disabled={!sel} aria-pressed={selLocked} onClick={() => apply((p) => toggleLock(p, selectedId!))}>
          {selLocked ? 'Unlock' : 'Lock'}
        </button>
        <button disabled={!canEdit} onClick={() => apply((p) => removePiece(p, selectedId!))}>Remove from artboard</button>
        <button disabled={history.past.length === 0 || composing} onClick={() => setHistory(undo)}>
          Undo ({history.past.length})
        </button>
        <span style={{ width: 16 }} />
        <button disabled={!images || project.placements.length === 0} onClick={() => void runExport('artwork')}>
          Export artwork PNG
        </button>
        <button disabled={!images || project.placements.length === 0} onClick={() => void runExport('guide')}>
          Export assembly guide
        </button>
      </div>
      <ComposePanel
        project={project}
        images={images}
        masks={masks}
        onAccept={acceptProposal}
        onBusyChange={setComposing}
      />
      <p aria-live="polite" data-testid="selection-status">{status}</p>
      {error && <p role="alert" style={{ color: '#b00020' }}>{error}</p>}
      {exportMsg && <p role="status" data-testid="export-status">{exportMsg}</p>}
      {!images && !error && <p>Loading textures…</p>}
      <canvas
        ref={canvasRef}
        tabIndex={0}
        aria-label={`Artboard ${project.canvasWidth}×${project.canvasHeight}. Keys: R rotate, Shift+R rotate back, [ ] layer, L lock, arrows move, Delete remove, Ctrl+Z undo.`}
        style={{ width: '100%', maxWidth: project.canvasWidth, aspectRatio: `${project.canvasWidth} / ${project.canvasHeight}`, border: '1px solid #999', touchAction: 'none', display: 'block' }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
      />
      <h2 style={{ fontSize: 15 }}>Inventory ({project.pieces.length} pieces · shared scale {project.sharedScale.toFixed(4)})</h2>
      <ul style={{ display: 'flex', flexWrap: 'wrap', gap: 8, listStyle: 'none', padding: 0 }}>
        {project.pieces.map((p) => {
          const placed = !!getPlacement(project, p.id);
          const locked = isLocked(project, p.id);
          return (
            <li key={p.id} style={{ textAlign: 'center', outline: p.id === selectedId ? '2px solid #0066ff' : 'none', padding: 4 }}>
              <button
                onClick={() => setSelectedId(placed ? p.id : null)}
                aria-label={`Select ${p.id}`}
                style={{ padding: 0, border: 'none', background: 'none', cursor: 'pointer' }}
              >
                <img src={p.png} alt={`Piece ${p.id}`} style={{ ...checker, width: 80, height: 80, objectFit: 'contain' }} />
              </button>
              <div>{p.id} · {p.width}×{p.height}</div>
              <div>{locked ? 'locked' : placed ? 'placed' : 'in inventory'}</div>
              {!placed && (
                <button
                  onClick={() => {
                    apply((pr) => placePiece(pr, p.id));
                    setSelectedId(p.id);
                  }}
                >
                  Add to artboard
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
