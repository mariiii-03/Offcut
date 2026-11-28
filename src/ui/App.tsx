import { useState } from 'react';
import { createProject, fitScale, layoutFromSource, type Project } from '../core/layout';
import { alphaMaskFromRGBA, type AlphaMask } from '../core/render';
import { Editor } from './Editor';
import { ImportPanel, type ImportOutcome } from './ImportPanel';

export const ARTBOARD_WIDTH = 1200;

interface Session {
  key: number;
  project: Project;
  masks: Map<string, AlphaMask>;
}

export function buildSession(o: ImportOutcome, key: number): Session | string {
  const { width: pw, height: ph } = o.photo;
  const cw = ARTBOARD_WIDTH;
  const ch = Math.round((ARTBOARD_WIDTH * ph) / pw);
  const project = createProject(o.pieces, cw, ch, fitScale(pw, ph, cw, ch));
  const r = layoutFromSource(project, pw, ph);
  if (!r.ok) return `Could not lay out extracted pieces: ${r.error}`;
  const masks = new Map(o.result.components.map((c) => [c.id, alphaMaskFromRGBA(c.crop)]));
  return { key, project: r.project, masks };
}

export function App({ fixtureUrl }: { fixtureUrl?: string }) {
  const [session, setSession] = useState<Session | null>(null);
  const [error, setError] = useState<string | null>(null);

  return (
    <main style={{ fontFamily: 'system-ui, sans-serif', padding: 16, maxWidth: 1260 }}>
      <h1 style={{ fontSize: 18 }}>OFFCUT</h1>
      {fixtureUrl && (
        <p role="note" style={{ background: '#fff3cd', padding: 6 }}>
          SYNTHETIC FIXTURE ({fixtureUrl}). This is a generated test image, not a real photograph.
        </p>
      )}
      <ImportPanel
        fixtureUrl={fixtureUrl}
        onImported={(o) => {
          const s = buildSession(o, Date.now());
          if (typeof s === 'string') {
            setError(s);
            setSession(null);
          } else {
            setError(null);
            setSession(s);
          }
        }}
      />
      {error && <p role="alert" style={{ color: '#b00020' }}>{error}</p>}
      {session && <Editor key={session.key} initial={session.project} masks={session.masks} />}
    </main>
  );
}
