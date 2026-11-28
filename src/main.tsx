import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './ui/App';
import './ui/styles.css';

// Dev-only: ?fixture=/tests/fixtures/<file> auto-imports a synthetic test image.
let fixtureUrl: string | undefined;
if (import.meta.env.DEV) {
  const f = new URLSearchParams(location.search).get('fixture');
  if (f && /^\/tests\/fixtures\/[\w.-]+\.(png|jpe?g|webp)$/.test(f)) fixtureUrl = f;
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App fixtureUrl={fixtureUrl} />
  </StrictMode>,
);
