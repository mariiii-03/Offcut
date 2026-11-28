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
import { findObscured, type AlphaMask, type PieceImages } from '../core/render';
import { Icon } from './icons';

export interface Proposal {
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

/** Goal input + one request per Compose press. The proposal is handed to the Editor for preview. */
export function ComposePanel({
  project,
  images,
  masks,
  disabled,
  onProposal,
  onBusyChange,
  onError,
}: {
  project: Project;
  images: PieceImages | null;
  masks: Map<string, AlphaMask>;
  disabled: boolean;
  onProposal: (p: Proposal) => void;
  onBusyChange: (busy: boolean) => void;
  onError: (msg: string) => void;
}) {
  const [goal, setGoal] = useState('');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<AiStatus | null>(null);
  const ctl = useRef<AbortController | null>(null);

  useEffect(() => {
    fetch('/api/compose')
      .then((r) => r.json())
      .then((s: AiStatus) => setStatus(s))
      .catch(() => setStatus({ configured: false, error: 'Composition server unreachable.' }));
    return () => ctl.current?.abort();
  }, []);

  function setBusyBoth(b: boolean) {
    setBusy(b);
    onBusyChange(b);
  }

  async function compose() {
    if (!images || busy || disabled) return;
    if (!goal.trim()) {
      onError('Describe what to make, for example "a bird in flight".');
      return;
    }
    const base = project;
    const controller = new AbortController();
    ctl.current = controller;
    setBusyBoth(true);
    try {
      const req = buildComposeRequest(base, goal, buildContactSheet(base, images));
      const res = await requestComposition(req, { signal: controller.signal });
      const checked = parseProposal({ placements: res.placements }, base);
      if (!checked.ok) throw new ComposeError('INVALID_PROPOSAL', `Rejected proposal: ${checked.error}`);
      onProposal({ project: checked.project, source: res.source, model: res.model, obscured: findObscured(checked.project, masks) });
    } catch (e) {
      const msg = e instanceof ComposeError ? `${e.code}: ${e.message}` : `Composition failed: ${String(e)}`;
      onError(`${msg} Your current artwork is unchanged.`);
    } finally {
      ctl.current = null;
      setBusyBoth(false);
    }
  }

  const available = !!status?.configured;
  const badge =
    status === null ? null : !available ? (
      <span className="chip">Unavailable</span>
    ) : status.source === 'fixture' ? (
      <span className="chip warn">Fixture · not AI</span>
    ) : (
      <span className="chip ok">Live</span>
    );

  return (
    <section className="panel card" aria-label="AI Compose">
      <div className="ai-head">
        <h2>
          <Icon.sparkle />
          AI Compose
        </h2>
        <span className="spacer" />
        {badge}
      </div>
      <p className="hint" data-testid="ai-status">
        {status === null
          ? 'Checking AI configuration…'
          : !available
            ? `AI unavailable: ${status.error ?? 'not configured'} Manual editing (non-AI) remains available.`
            : status.source === 'fixture'
              ? 'AI provider: FIXTURE (offline test arrangement, not AI).'
              : 'AI provider: configured (live inference). Proposals are validated before preview.'}
      </p>
      <label className="sr-only" htmlFor="goal">
        Creative goal
      </label>
      <textarea
        id="goal"
        className="goal"
        value={goal}
        maxLength={GOAL_MAX_LENGTH}
        onChange={(e) => setGoal(e.target.value)}
        placeholder="Describe a simple silhouette, e.g. a bird in flight"
        disabled={busy}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            void compose();
          }
        }}
      />
      <p className="hint lock-hint">
        <Icon.lock /> Locked pieces are always kept exactly in place. One request per press; nothing changes until you accept.
      </p>
      <div className={`ai-actions${busy ? ' busy' : ''}`}>
        <button className="btn primary" onClick={() => void compose()} disabled={busy || !images || !available || disabled}>
          <Icon.sparkle />
          {busy ? 'Composing…' : 'Compose'}
        </button>
        {busy && (
          <button className="btn" onClick={() => ctl.current?.abort()}>
            Cancel
          </button>
        )}
      </div>
      {busy && (
        <p role="status" className="hint">
          Waiting for the model. Your current artwork stays as it is.
        </p>
      )}
    </section>
  );
}
