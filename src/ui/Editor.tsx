import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  clampCenter,
  commitChange,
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
import { parseProposal } from '../core/compose';
import { downloadBlob, exportArtworkPng, exportGuidePng } from '../core/export';
import { ARTBOARD_BACKGROUND, hitTest, loadPieceImages, renderProject, type AlphaMask, type PieceImages } from '../core/render';
import { TopBar } from './TopBar';
import { ComposePanel, type Proposal } from './ComposePanel';
import { WorkflowSteps } from './ImportPanel';
import { Icon } from './icons';

interface Drag {
  id: string;
  pointerId: number;
  dx: number;
  dy: number;
  base: Project;
  moved: boolean;
}

type Toast = { kind: 'error' | 'ok' | 'warn'; text: string } | null;

export function Editor({
  initial,
  masks,
  title,
  synthetic,
  importButton,
  sidebarExtras,
}: {
  initial: Project;
  masks: Map<string, AlphaMask>;
  title: string;
  synthetic: boolean;
  importButton: React.ReactNode;
  sidebarExtras: React.ReactNode;
}) {
  const [history, setHistory] = useState<History>({ past: [], present: initial });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [toast, setToast] = useState<Toast>(null);
  const [images, setImages] = useState<PieceImages | null>(null);
  const [composing, setComposing] = useState(false);
  const [proposal, setProposal] = useState<Proposal | null>(null);
  const [exported, setExported] = useState(false);
  const [tab, setTab] = useState<'edit' | 'layers'>('edit');
  const [display, setDisplay] = useState<{ w: number; h: number } | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDetailsElement>(null);
  const drag = useRef<Drag | null>(null);
  const project = history.present;
  const shown = proposal?.project ?? project;
  const frozen = composing || !!proposal;

  const setError = (text: string | null) => setToast(text ? { kind: 'error', text } : null);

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

  // Fit the artboard into the stage without distortion.
  useLayoutEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const fit = () => {
      const cs = getComputedStyle(el);
      const aw = el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
      const ah = el.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
      const k = Math.min(aw / project.canvasWidth, ah / project.canvasHeight);
      if (k > 0) setDisplay({ w: Math.floor(project.canvasWidth * k), h: Math.floor(project.canvasHeight * k) });
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [project.canvasWidth, project.canvasHeight]);

  useEffect(() => {
    const cv = canvasRef.current;
    if (!cv || !images || !display) return;
    const dpr = window.devicePixelRatio || 1;
    const k = (display.w / shown.canvasWidth) * dpr;
    cv.width = Math.round(shown.canvasWidth * k);
    cv.height = Math.round(shown.canvasHeight * k);
    renderProject(cv.getContext('2d')!, shown, images, {
      overlay: true,
      selectedId: proposal ? null : selectedId,
      pixelScale: k,
      background: ARTBOARD_BACKGROUND,
    });
  }, [shown, images, selectedId, display, proposal]);

  const apply = useCallback(
    (fn: (p: Project) => Result) => {
      if (composing) return setError('Editing is paused while a composition is in progress.');
      if (proposal) return setError('Accept or discard the proposal before editing.');
      const r = fn(history.present);
      if (!r.ok) return setError(r.error);
      setToast(null);
      setHistory((h) => pushHistory(h, r.project));
    },
    [history.present, composing, proposal],
  );

  async function runExport(kind: 'artwork' | 'guide') {
    if (menuRef.current) menuRef.current.open = false;
    if (!images) return;
    try {
      const blob = kind === 'artwork' ? await exportArtworkPng(project, images) : await exportGuidePng(project, images);
      downloadBlob(blob, kind === 'artwork' ? 'offcut-artwork.png' : 'offcut-assembly-guide.png');
      setExported(true);
      setToast({ kind: 'ok', text: `Exported ${kind === 'artwork' ? 'artwork PNG' : 'assembly guide'} (${Math.round(blob.size / 1024)} KB).` });
    } catch (e) {
      setError(`Export failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  function acceptProposal() {
    if (!proposal) return;
    // Re-validate against the current accepted project.
    const checked = parseProposal({ placements: proposal.project.placements }, project);
    const r = checked.ok ? commitChange(project, checked.project) : checked;
    if (!r.ok) return setError(`Could not accept proposal: ${r.error}`);
    setHistory((h) => pushHistory(h, r.project));
    setProposal(null);
    setSelectedId(null);
    setToast({ kind: 'ok', text: 'Proposal accepted. Undo restores the previous layout.' });
  }

  function toArtboard(e: React.PointerEvent<HTMLCanvasElement>): [number, number] {
    const rect = e.currentTarget.getBoundingClientRect();
    return [
      ((e.clientX - rect.left) / rect.width) * project.canvasWidth,
      ((e.clientY - rect.top) / rect.height) * project.canvasHeight,
    ];
  }

  function onPointerDown(e: React.PointerEvent<HTMLCanvasElement>) {
    if (e.button !== 0 || drag.current) return;
    if (proposal) return setError('Accept or discard the proposal before editing.');
    const [x, y] = toArtboard(e);
    const id = hitTest(project, masks, x, y);
    setSelectedId(id);
    setToast(null);
    if (!id || composing) return;
    if (isLocked(project, id)) return setError(`${id} is locked. Unlock it to change it.`);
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
  const canEdit = !!sel && !selLocked && !frozen;
  const canUndo = history.past.length > 0 && !frozen;
  const sorted = project.placements.slice().sort((a, b) => b.layer - a.layer);
  const layerRank = sel ? project.placements.filter((p) => p.layer <= sel.layer).length : 0;

  const onKeyDown = (e: React.KeyboardEvent) => {
    const tag = (e.target as HTMLElement).tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA') return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      if (canUndo) setHistory(undo);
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
      const step = e.shiftKey ? 10 : 1;
      const dx = k === 'ArrowLeft' ? -step : k === 'ArrowRight' ? step : 0;
      const dy = k === 'ArrowUp' ? -step : k === 'ArrowDown' ? step : 0;
      apply((p) => movePiece(p, selectedId, sel.cx + dx, sel.cy + dy));
    } else return;
    e.preventDefault();
  };

  const status =
    !sel || !selectedId
      ? 'No piece selected.'
      : `${selectedId} · centre (${sel.cx.toFixed(1)}, ${sel.cy.toFixed(1)}) · ${sel.angleDeg}° · layer ${sel.layer}${selLocked ? ' · locked' : ''}`;
  const pieceOf = (id: string) => project.pieces.find((p) => p.id === id)!;

  return (
    <div className="app" onKeyDown={onKeyDown}>
      <TopBar
        title={title}
        badges={
          <>
            {synthetic && (
              <span className="chip warn" role="note" title="Generated test image, not a real photograph">
                SYNTHETIC FIXTURE · not a real photo
              </span>
            )}
            <span className="chip">{project.pieces.length} pieces</span>
          </>
        }
      >
        <button className="btn ghost" aria-label={`Undo (${history.past.length})`} disabled={!canUndo} onClick={() => setHistory(undo)}>
          <Icon.undo />
          Undo
        </button>
        <span className="divider" />
        {importButton}
        <details className="menu" ref={menuRef}>
          <summary className="btn primary" aria-label="Export menu" aria-disabled={!images || project.placements.length === 0}>
            <Icon.download />
            Export
            <Icon.chevron />
          </summary>
          <div className="menu-list" role="menu">
            <button role="menuitem" className="btn" disabled={!images || project.placements.length === 0} onClick={() => void runExport('artwork')}>
              Export artwork PNG
            </button>
            <button role="menuitem" className="btn" disabled={!images || project.placements.length === 0} onClick={() => void runExport('guide')}>
              Export assembly guide
            </button>
          </div>
        </details>
      </TopBar>

      <main className="workspace">
        <nav className="panel sidebar" aria-label="Workflow">
          <WorkflowSteps imported editing exported={exported} />
          {sidebarExtras}
        </nav>

        <section className="panel stage" aria-label="Artboard">
          {proposal ? (
            <div className="pill proposal-bar" data-testid="proposal">
              <p>
                {proposal.source === 'fixture'
                  ? 'Proposal preview: FIXTURE output (deterministic test arrangement, NOT AI)'
                  : `Proposal preview: live AI output (${proposal.model}), validated`}
                {' · '}
                {proposal.project.placements.length} of {proposal.project.pieces.length} pieces placed
                {proposal.obscured.length > 0 && ` · hidden under others: ${proposal.obscured.join(', ')}`}
              </p>
              <button className="btn sm primary" onClick={acceptProposal}>
                Accept proposal
              </button>
              <button className="btn sm" onClick={() => setProposal(null)}>
                Discard proposal
              </button>
            </div>
          ) : (
            <div className="pill">
              <span className="status" aria-live="polite" data-testid="selection-status">
                {status}
              </span>
            </div>
          )}
          <div className="canvas-wrap" ref={wrapRef}>
            <canvas
              ref={canvasRef}
              tabIndex={0}
              className={`artboard${proposal ? ' previewing' : ''}`}
              aria-label={`Artboard ${project.canvasWidth}×${project.canvasHeight}. Keys: R rotate, Shift+R rotate back, [ ] layer, L lock, arrows move, Delete remove, Ctrl+Z undo.`}
              style={display ? { width: display.w, height: display.h } : { visibility: 'hidden' }}
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={endDrag}
              onPointerCancel={endDrag}
            />
          </div>
          {!images && !toast && <div className="toast">Loading textures…</div>}
          {toast && (
            <div
              className={`toast ${toast.kind}`}
              role={toast.kind === 'error' ? 'alert' : 'status'}
              data-testid={toast.text.startsWith('Exported') ? 'export-status' : undefined}
            >
              {toast.text}
            </div>
          )}
        </section>

        <aside className="right" aria-label="Inspector">
          <section className="panel card">
            <div className="tabs" role="tablist">
              <button role="tab" className="tab" aria-selected={tab === 'edit'} onClick={() => setTab('edit')}>
                <Icon.sliders />
                Edit
              </button>
              <button role="tab" className="tab" aria-selected={tab === 'layers'} onClick={() => setTab('layers')}>
                <Icon.layers />
                Layers
              </button>
            </div>
            {tab === 'edit' ? (
              sel && selectedId ? (
                <>
                  <div className="card-head">
                    <h2>Piece {selectedId}</h2>
                    <span className={`chip${selLocked ? ' accent' : ''}`}>{selLocked ? 'Locked' : `${pieceOf(selectedId).width}×${pieceOf(selectedId).height}px`}</span>
                  </div>
                  <div className="row">
                    <span className="row-label">Rotation</span>
                    <div className="row-controls">
                      <button className="btn icon" aria-label="Rotate −15°" title="Rotate −15° (Shift+R)" disabled={!canEdit} onClick={() => apply((p) => rotatePiece(p, selectedId, -1))}>
                        <Icon.rotL />
                      </button>
                      <span className="value" aria-label="Angle">{sel.angleDeg}°</span>
                      <button className="btn icon" aria-label="Rotate +15°" title="Rotate +15° (R)" disabled={!canEdit} onClick={() => apply((p) => rotatePiece(p, selectedId, 1))}>
                        <Icon.rotR />
                      </button>
                    </div>
                  </div>
                  <div className="row">
                    <span className="row-label">Layer</span>
                    <div className="row-controls">
                      <button className="btn icon" aria-label="Send backward" title="Send backward ([)" disabled={!canEdit} onClick={() => apply((p) => shiftLayer(p, selectedId, -1))}>
                        <Icon.back />
                      </button>
                      <span className="value">{layerRank} / {project.placements.length}</span>
                      <button className="btn icon" aria-label="Bring forward" title="Bring forward (])" disabled={!canEdit} onClick={() => apply((p) => shiftLayer(p, selectedId, 1))}>
                        <Icon.front />
                      </button>
                    </div>
                  </div>
                  <button
                    className="row switch-row"
                    role="switch"
                    aria-checked={selLocked}
                    disabled={frozen}
                    onClick={() => apply((p) => toggleLock(p, selectedId))}
                  >
                    <span className="label">
                      {selLocked ? <Icon.lock /> : <Icon.unlock />}
                      {selLocked ? 'Unlock piece' : 'Lock piece'}
                    </span>
                    <span className={`switch${selLocked ? ' on' : ''}`} />
                  </button>
                  <button className="btn danger" disabled={!canEdit} onClick={() => apply((p) => removePiece(p, selectedId))}>
                    <Icon.trash />
                    Remove from artboard
                  </button>
                </>
              ) : (
                <p className="hint">Select a piece on the artboard or in the tray. Drag to move; rotate in 15° steps. Pieces keep their photographed size.</p>
              )
            ) : (
              <ul className="layers" aria-label="Layers, top first">
                {sorted.map((pl) => (
                  <li key={pl.pieceId}>
                    <button aria-current={pl.pieceId === selectedId} onClick={() => { setSelectedId(pl.pieceId); setTab('edit'); }}>
                      <img src={pieceOf(pl.pieceId).png} alt="" />
                      {pl.pieceId}
                      <span className="meta">
                        {isLocked(project, pl.pieceId) ? 'locked · ' : ''}
                        {pl.angleDeg}°
                      </span>
                    </button>
                  </li>
                ))}
                {sorted.length === 0 && <li className="hint">The artboard is empty.</li>}
              </ul>
            )}
          </section>
          <ComposePanel
            project={project}
            images={images}
            masks={masks}
            disabled={!!proposal}
            onProposal={(p) => {
              setProposal(p);
              setToast(p.obscured.length ? { kind: 'warn', text: `Review: ${p.obscured.join(', ')} fully hidden.` } : null);
            }}
            onBusyChange={setComposing}
            onError={(m) => setError(m)}
          />
        </aside>

        <section className="panel tray" aria-label="Extracted pieces">
          <div className="tray-head">
            <Icon.layers />
            Extracted Pieces ({project.pieces.length})
            <span className="muted small">· shared scale {project.sharedScale.toFixed(4)} · {project.placements.length} on artboard</span>
          </div>
          <ul className="tray-list">
            {project.pieces.map((p) => {
              const placed = !!getPlacement(project, p.id);
              const locked = isLocked(project, p.id);
              return (
                <li key={p.id} className={`piece-card${p.id === selectedId ? ' selected' : ''}${placed ? '' : ' unplaced'}`}>
                  <button className="thumb" aria-label={`Select ${p.id}`} onClick={() => setSelectedId(placed ? p.id : null)}>
                    <img src={p.png} alt={`Piece ${p.id}`} />
                  </button>
                  {locked && (
                    <span className="lock-badge" aria-label="locked">
                      <Icon.lock />
                    </span>
                  )}
                  {!placed && (
                    <button
                      className="btn sm primary add"
                      onClick={() => {
                        apply((pr) => placePiece(pr, p.id));
                        setSelectedId(p.id);
                      }}
                    >
                      Add to artboard
                    </button>
                  )}
                  <span className="label">
                    {p.id}
                    <span className="muted">{locked ? 'locked' : placed ? 'placed' : 'in tray'}</span>
                  </span>
                </li>
              );
            })}
          </ul>
        </section>
      </main>
    </div>
  );
}
