import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { ImportPanel } from './ui/ImportPanel';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <main style={{ fontFamily: 'system-ui, sans-serif', padding: 16 }}>
      <h1 style={{ fontSize: 18 }}>OFFCUT · extraction gate</h1>
      <ImportPanel />
    </main>
  </StrictMode>,
);
