import { useState } from 'react';
import { createProject, fitScale, layoutFromSource, type Project } from '../core/layout';
import { alphaMaskFromRGBA, type AlphaMask } from '../core/render';
import { Editor } from './Editor';
import { ExtractionSummary, ImportButton, WorkflowSteps, useImporter, type ImportOutcome } from './ImportPanel';
import { TopBar } from './TopBar';

export const ARTBOARD_WIDTH = 1200;

interface Session {
  key: number;
  fileName: string;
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
  return { key, fileName: o.fileName, project: r.project, masks };
}

/** Synthetic inputs are generated test images, never real photographs. */
export function isSyntheticName(name: string) {
  return /synthetic/i.test(name);
}

export function App({ fixtureUrl }: { fixtureUrl?: string }) {
  const [session, setSession] = useState<Session | null>(null);
  const [layoutError, setLayoutError] = useState<string | null>(null);
  const importer = useImporter((o) => {
    const s = buildSession(o, Date.now());
    if (typeof s === 'string') setLayoutError(s);
    else {
      setLayoutError(null);
      setSession(s);
    }
  }, fixtureUrl);

  const sidebarExtras = (
    <>
      <ExtractionSummary importer={importer} />
      {layoutError && <p role="alert" className="note error">{layoutError}</p>}
    </>
  );

  if (session) {
    return (
      <Editor
        key={session.key}
        initial={session.project}
        masks={session.masks}
        title={session.fileName}
        synthetic={isSyntheticName(session.fileName)}
        importButton={<ImportButton importer={importer} />}
        sidebarExtras={sidebarExtras}
      />
    );
  }

  return (
    <div className="app">
      <TopBar>
        <ImportButton importer={importer} />
      </TopBar>
      <main className="workspace empty">
        <nav className="panel sidebar" aria-label="Workflow">
          <WorkflowSteps imported={false} editing={false} exported={false} />
          {sidebarExtras}
        </nav>
        <section className="panel stage" aria-label="Artboard">
          <div className="empty-state">
            <h2>Start with real paper scraps</h2>
            <p>Import an overhead photo. OFFCUT extracts every piece with its own shape, texture and colour.</p>
            <ul>
              <li>5–8 flat scraps, separated, not touching the photo edge</li>
              <li>Plain matte background that contrasts with every scrap</li>
              <li>Even light, no shadows, camera straight overhead</li>
              <li>JPEG, PNG or WebP, at least 300 px on the short side</li>
            </ul>
            <ImportButton importer={importer} primary />
          </div>
        </section>
      </main>
    </div>
  );
}
