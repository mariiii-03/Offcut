// End-to-end check of the running app in headless Chrome (CDP).
// Inputs are SYNTHETIC generated images; composition uses the FIXTURE provider (NOT AI).
// Usage:
//   env OFFCUT_AI_PROVIDER=fixture npx vite --port 5179 --strictPort
//   google-chrome --headless=new --remote-debugging-port=9333 --user-data-dir=/tmp/offcut-chrome about:blank
//   node tests/e2e/workflow-check.mjs [port=5179] [results.json]
// With an unconfigured server (no OFFCUT_AI_PROVIDER) it only checks the non-AI fallback.
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { checker, connect, sleep } from './cdp.mjs';

const port = process.argv[2] ?? '5179';
const outJson = process.argv[3];
const FIX = resolve('tests/fixtures');
const DL = '/tmp/offcut-dl';
rmSync(DL, { recursive: true, force: true });
mkdirSync(DL);

const p = await connect();
const { check, results } = checker();
await p.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: DL });
await p.viewport(1600, 900);
await p.goto(`http://localhost:${port}/`);
await p.waitFor(`!!document.querySelector('input[type=file]')`);

const status = () => p.text('[data-testid=selection-status]');
const alert = () => p.text('[role=alert]');
const summary = () => p.text('[data-testid=extraction-summary]');
const inventory = () => p.ev(`[...document.querySelectorAll('.tray-list li')].map(l=>l.textContent).join('|')`);
const select = (id) => p.ev(`document.querySelector('[aria-label="Select ${id}"]').click()`);
const undoLabel = () => p.ev(`document.querySelector('button[aria-label^="Undo"]').getAttribute('aria-label')`);
async function importFile(name, expectEditor = true) {
  const before = await summary();
  await p.upload('input[type=file]', `${FIX}/${name}`);
  if (expectEditor) await p.waitFor(`!!document.querySelector('canvas.artboard') && ${JSON.stringify(before)} !== (document.querySelector('[data-testid=extraction-summary]')?.textContent ?? '')`);
  else await p.waitFor(`!!document.querySelector('[role=alert]')`);
  await sleep(500);
}

// --- Import & extraction (synthetic) ---
await importFile('synthetic-scraps.png');
const sum1 = await summary();
const inv1 = await inventory();
check('synthetic photo A: 6 pieces extracted', /Pieces6/.test(sum1), sum1);
await p.waitFor(`!document.querySelector('[data-testid=ai-status]')?.textContent.startsWith('Checking')`);
const ai = await p.text('[data-testid=ai-status]');
if (!ai.includes('FIXTURE')) {
  check('unconfigured: labelled non-AI, Compose disabled', ai.includes('Manual editing (non-AI)') && (await p.click('Compose')) === false, ai);
  finish();
}
check('fixture provider labelled as not AI', ai.includes('FIXTURE') && ai.includes('not AI'), ai);

// --- Manual editing ---
const ab = await p.artboard();
const toScreen = (x, y) => [ab.x + (x / 1200) * ab.w, ab.y + (y / 900) * ab.h];
let [sx, sy] = toScreen(645, 210); // centre of the yellow disc (P02) in artboard px
await p.move(sx, sy);
await p.down();
let s = await status();
check('pointer selects P02 via alpha hit test', /^P02/.test(s), s);
const c0 = s.match(/centre \(([\d.]+), ([\d.]+)\)/).slice(1).map(Number);
for (let k = 1; k <= 10; k++) {
  const [mx, my] = toScreen(645 + 15 * k, 210 + 10 * k);
  await p.move(mx, my);
}
await p.up();
await sleep(100);
s = await status();
const c1 = s.match(/centre \(([\d.]+), ([\d.]+)\)/).slice(1).map(Number);
check('drag moves by the pointer delta (+150, +100)', Math.abs(c1[0] - c0[0] - 150) < 0.5 && Math.abs(c1[1] - c0[1] - 100) < 0.5, `${c0} -> ${c1}`);
for (let i = 0; i < 3; i++) await p.click('Rotate +15°');
await sleep(50);
check('rotate 3 × 15°', (await status()).includes('· 45° ·'), await status());
await p.click('Rotate −15°');
await sleep(50);
s = await status();
check('rotate back 15°', s.includes('· 30° ·'), s);
const l0 = Number(s.match(/layer (\d+)/)[1]);
await p.click('Bring forward');
await sleep(50);
check('bring forward', Number((await status()).match(/layer (\d+)/)[1]) === l0 + 1, await status());
[sx, sy] = toScreen(6, 6);
await p.clickAt(sx, sy);
await sleep(50);
check('click on empty artboard selects nothing', (await status()) === 'No piece selected.');
check('relative size preserved (P02 inventory size unchanged)', (await inventory()) === inv1);

// --- Lock ---
await select('P02');
await sleep(50);
await p.click('Lock piece');
await sleep(50);
const locked = await status();
check('lock P02', locked.endsWith('locked'), locked);
check('rotate disabled when locked', (await p.click('Rotate +15°')) === false);
[sx, sy] = toScreen(c1[0], c1[1]);
await p.move(sx, sy);
await p.down();
await p.move(sx + 120, sy + 90, { steps: 5 });
await p.up();
await sleep(50);
check('locked piece cannot be dragged', (await status()) === locked, await alert());

// --- Composition (FIXTURE, not AI) ---
await p.click('Compose');
await sleep(80);
check('empty goal rejected', (await alert()).includes('Describe'));
await p.ev(`document.querySelector('#goal').focus()`);
await p.type('a bird in flight');
const undo0 = await undoLabel();
await p.click('Compose');
await p.waitFor(`!!document.querySelector('[data-testid=proposal]')`);
const ptxt = await p.text('[data-testid=proposal] p');
check('proposal preview labelled FIXTURE / NOT AI', ptxt.includes('FIXTURE') && ptxt.includes('NOT AI'), ptxt);
check('accepted artwork unchanged while previewing', (await undoLabel()) === undo0);
await p.click('Discard proposal');
await sleep(80);
check('discard removes preview', !(await p.ev(`!!document.querySelector('[data-testid=proposal]')`)));
await p.click('Compose');
await p.waitFor(`!!document.querySelector('[data-testid=proposal]')`);
await p.click('Accept proposal');
await sleep(120);
check('accept adds an undo snapshot', (await undoLabel()) !== undo0, `${undo0} -> ${await undoLabel()}`);
await select('P02');
await sleep(50);
check('locked P02 identical after recomposition', (await status()) === locked, await status());
await select('P01');
await sleep(50);
const p01 = await status();
await p.click('Compose');
await p.waitFor(`!!document.querySelector('[data-testid=proposal]')`);
await p.click('Accept proposal');
await sleep(120);
await select('P02');
await sleep(50);
check('second recomposition preserves lock exactly', (await status()) === locked);

// --- Failure 2: composition server unreachable (DevTools offline) ---
// The next /api/compose request is refused at the network layer (simulated outage).
p.on('Fetch.requestPaused', (e) => p.send('Fetch.failRequest', { requestId: e.requestId, errorReason: 'ConnectionRefused' }));
await p.send('Fetch.enable', { patterns: [{ urlPattern: '*/api/compose' }] });
const undoBeforeFail = await undoLabel();
await p.click('Compose');
await p.waitFor(`(document.querySelector('[role=alert]')?.textContent ?? '').includes('unchanged')`);
const netErr = await alert();
await p.send('Fetch.disable');
check('refused compose request fails with NETWORK and keeps artwork', netErr.startsWith('NETWORK') && (await undoLabel()) === undoBeforeFail && (await status()) === locked, netErr);

// --- Undo ---
await p.click('Undo');
await sleep(60);
await select('P01');
await sleep(50);
check('undo returns to first accepted composition', (await status()) === p01, await status());

// --- Exports ---
await p.click('Export menu');
await p.click('Export artwork PNG');
await p.waitFor(`!!document.querySelector('[data-testid=export-status]')`);
await p.click('Export menu');
await p.click('Export assembly guide');
await sleep(1500);
const files = readdirSync(DL);
const dims = (f) => {
  const b = readFileSync(`${DL}/${f}`);
  return `${b.readUInt32BE(16)}x${b.readUInt32BE(20)}`;
};
check('artwork PNG at native resolution', files.includes('offcut-artwork.png') && dims('offcut-artwork.png') === '1600x1200', files.includes('offcut-artwork.png') ? dims('offcut-artwork.png') : String(files));
check('assembly guide PNG exported', files.includes('offcut-assembly-guide.png'), files.includes('offcut-assembly-guide.png') ? dims('offcut-assembly-guide.png') : '');
check('workflow marks Export done', await p.ev(`[...document.querySelectorAll('.step')].at(-1).classList.contains('done')`));
const artworkStatus = await status();

// --- Failure 1: unsupported photo (piece touches edge) keeps current work ---
await importFile('synthetic-scraps-edge.png', false);
const edgeErr = await alert();
check('edge-touching photo rejected with PIECE_TOUCHES_EDGE; artwork kept', edgeErr.startsWith('PIECE_TOUCHES_EDGE') && (await status()) === artworkStatus, edgeErr.slice(0, 80));

// --- Challenging input: touching pieces -> merged warning ---
await importFile('synthetic-scraps-touching.png');
const warn = await p.ev(`[...document.querySelectorAll('.side-section .note.warn')].map(n=>n.textContent).join(' ')`);
check('touching pieces imported with POSSIBLY_MERGED warning', /irregular outline/.test(warn), `${(await summary()).match(/Pieces\d+/)} · ${warn.slice(0, 60)}`);

// --- Second synthetic photo + repeatability ---
await importFile('synthetic-scraps-second.png');
check('synthetic photo B: 7 pieces extracted', /Pieces7/.test(await summary()), await summary());
await importFile('synthetic-scraps.png');
check('repeat import of photo A gives identical IDs and sizes', (await summary()) === sum1 && (await inventory()) === inv1);

// --- Empty artboard disables export ---
for (const id of ['P01', 'P02', 'P03', 'P04', 'P05', 'P06']) {
  await select(id);
  await sleep(20);
  await p.click('Remove from artboard');
  await sleep(20);
}
await p.click('Export menu');
check('empty artboard disables export', (await p.click('Export artwork PNG')) === false);
finish();

function finish() {
  console.log('console/exceptions:', p.logs.length ? p.logs : 'none');
  const passed = results.filter((r) => r.startsWith('PASS')).length;
  console.log(`${passed}/${results.length} checks passed`);
  if (outJson) writeFileSync(outJson, JSON.stringify({ port, results, logs: p.logs }, null, 2));
  p.ws.close();
  process.exit(passed === results.length && p.logs.length === 0 ? 0 : 1);
}
