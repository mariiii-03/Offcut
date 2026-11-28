import { useEffect, useRef, useState } from 'react';
import {
  ComposeError,
  GOAL_MAX_LENGTH,
  buildComposeRequest,
  buildContactSheet,
  parseProposal,
  requestComposition,
  type ProposalSource,
} from '../core/compose';
import type { Project } from '../core/layout';
import { findObscured, renderProject, type AlphaMask, type PieceImages } from '../core/render';

interface Proposal {
  project: Project;
  source: ProposalSource;
  model: string;
  obscured: string[];
}

interface AiStatus {
  configured: boolean;
  source?: ProposalSource;
  error?: string;
}

export function ComposePanel({
  project,
  images,
  masks,
  onAccept,
  onBusyChange,
}: {
  project: Project;
  images: PieceImages | null;
  masks: Map<string, AlphaMask>;
  onAccept: (p: Project) => string | null;
  onBusyChange: (busy: boolean) => void;
}) {
  const [goal, setGoal] = useState('');
  const [busy, setBusy] = useState(false);
  const [proposal, setProposal] = useState<Proposal | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<AiStatus | null>(null);
  const ctl = useRef<AbortController | null>(null);
  const previewRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    fetch('/api/compose')
      .then((r) => r.json())
      .then((s: AiStatus) => setStatus(s))
      .catch(() => setStatus({ configured: false, error: 'Composition server unreachable.' }));
    return () => ctl.current?.abort();
  }, []);

  useEffect(() => {
    const cv = previewRef.current;
    if (!cv || !proposal || !images) return;
    const dpr = window.devicePixelRatio || 1;
    cv.width = Math.round(proposal.project.canvasWidth * dpr);
    cv.height = Math.round(proposal.project.canvasHeight * dpr);
    renderProject(cv.getContext('2d')!, proposal.project, images, { overlay: true, pixelScale: dpr });
  }, [proposal, images]);

  function setBusyBoth(b: boolean) {
    setBusy(b);
    onBusyChange(b);
  }

  async function compose() {
    if (!images || busy) return;
    if (!goal.trim()) {
      setError('Describe what to make, for example "a bird in flight".');
      return;
    }
    const base = project;
    const controller = new AbortController();
    ctl.current = controller;
    setError(null);
    setProposal(null);
    setBusyBoth(true);
    try {
      const req = buildComposeRequest(base, goal, buildContactSheet(base, images));
      const res = await requestComposition(req, { signal: controller.signal });
      const checked = parseProposal({ placements: res.placements }, base);
      if (!checked.ok) throw new ComposeError('INVALID_PROPOSAL', `Rejected proposal: ${checked.error}`);
      setProposal({
        project: checked.project,
        source: res.source,
        model: res.model,
        obscured: findObscured(checked.project, masks),
      });
    } catch (e) {
      const msg = e instanceof ComposeError ? `${e.code}: ${e.message}` : `Composition failed: ${String(e)}`;
      setError(`${msg} Your current artwork is unchanged.`);
    } finally {
      ctl.current = null;
      setBusyBoth(false);
    }
  }

  function accept() {
    if (!proposal) return;
    // Re-validate against the current project in case it changed since the request.
    const checked = parseProposal({ placements: proposal.project.placements }, project);
    const err = checked.ok ? onAccept(checked.project) : checked.error;
    if (err) setError(`Could not accept proposal: ${err}`);
    else setProposal(null);
  }

  const available = status?.configured;
  return (
    <section aria-label="Compose" style={{ border: '1px solid #ccc', padding: 8, margin: '8px 0' }}>
      <p data-testid="ai-status">
        {status === null
          ? 'Checking AI configuration…'
          : !available
            ? `AI unavailable: ${status.error ?? 'not configured'} Manual editing (non-AI) remains available.`
            : status.source === 'fixture'
              ? 'AI provider: FIXTURE (offline test arrangement, not AI).'
              : 'AI provider: configured (live inference).'}
      </p>
      <label>
        Goal:{' '}
        <input
          value={goal}
          maxLength={GOAL_MAX_LENGTH}
          onChange={(e) => setGoal(e.target.value)}
          placeholder="a bird in flight"
          disabled={busy}
          style={{ width: 320 }}
          onKeyDown={(e) => e.key === 'Enter' && void compose()}
        />
      </label>{' '}
      <button onClick={() => void compose()} disabled={busy || !images || !available}>
        Compose
      </button>{' '}
      {busy && (
        <>
          <span role="status">Composing… (current artwork stays as is)</span>{' '}
          <button onClick={() => ctl.current?.abort()}>Cancel</button>
        </>
      )}
      {error && <p role="alert" style={{ color: '#b00020' }}>{error}</p>}
      {proposal && (
        <div data-testid="proposal">
          <p style={{ fontWeight: 'bold' }}>
            {proposal.source === 'fixture'
              ? 'Proposal preview: FIXTURE output (deterministic test arrangement, NOT AI)'
              : `Proposal preview: live AI output (${proposal.model}), validated`}
            {' · '}
            {proposal.project.placements.length} of {proposal.project.pieces.length} pieces placed
          </p>
          {proposal.obscured.length > 0 && (
            <p role="status" style={{ color: '#8a5a00' }}>
              Fully hidden under other pieces: {proposal.obscured.join(', ')}. Review before accepting.
            </p>
          )}
          <canvas
            ref={previewRef}
            style={{ width: '100%', maxWidth: proposal.project.canvasWidth, aspectRatio: `${proposal.project.canvasWidth} / ${proposal.project.canvasHeight}`, border: '2px dashed #0066ff', display: 'block' }}
          />
          <button onClick={accept}>Accept proposal</button> <button onClick={() => setProposal(null)}>Discard proposal</button>
        </div>
      )}
    </section>
  );
}
