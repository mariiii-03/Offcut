// Full workflow in headless Chrome (CDP). SYNTHETIC photo + FIXTURE composition provider. Not live AI.
// Usage:
//   env OFFCUT_AI_PROVIDER=fixture npx vite --port 5179 --strictPort
//   google-chrome --headless=new --remote-debugging-port=9333 --user-data-dir=/tmp/offcut-chrome about:blank
//   node tests/e2e/workflow-check.mjs 5179 /tmp/offcut-shot.png
// With an unconfigured server on port 5180 it only checks the non-AI fallback label.
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
const DL = '/tmp/offcut-dl';
rmSync(DL, { recursive: true, force: true });
mkdirSync(DL);
const port = process.argv[2] ?? '5179';
const shotPath = process.argv[3] ?? '/tmp/offcut-shot2.png';
const targets = await (await fetch('http://127.0.0.1:9333/json')).json();
const ws = new WebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl);
await new Promise((r) => (ws.onopen = r));
let id = 0;
const pending = new Map();
const logs = [];
ws.onmessage = (m) => {
  const d = JSON.parse(m.data);
  if (d.id && pending.has(d.id)) { pending.get(d.id)(d); pending.delete(d.id); }
  if (d.method === 'Runtime.exceptionThrown') logs.push('EXC ' + (d.params.exceptionDetails.exception?.description ?? ''));
  if (d.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(d.params.type)) logs.push(d.params.type + ' ' + d.params.args.map((a) => a.value ?? a.description).join(' '));
};
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async (expr) => (await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })).result.result?.value;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const check = (name, cond, extra = '') => { if (!cond) fails++; console.log(`${cond ? 'PASS' : 'FAIL'} ${name} ${extra}`); };
const text = (sel) => ev(`document.querySelector(${JSON.stringify(sel)})?.textContent ?? ''`);
const click = (label) => ev(`(()=>{const b=[...document.querySelectorAll('button')].find(b=>b.textContent.trim().startsWith(${JSON.stringify(label)}));if(!b||b.disabled)return false;b.click();return true})()`);
const waitFor = async (expr, ms = 10000) => { for (let t = 0; t < ms; t += 100) { if (await ev(expr)) return true; await sleep(100); } return false; };

await send('Runtime.enable');
await send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: DL });
await send('Emulation.setDeviceMetricsOverride', { width: 1400, height: 2000, deviceScaleFactor: 1, mobile: false });
await send('Page.navigate', { url: `http://localhost:${port}/?fixture=/tests/fixtures/synthetic-scraps.png` });
await waitFor(`!!document.querySelector('[data-testid=ai-status]') && !document.querySelector('[data-testid=ai-status]').textContent.startsWith('Checking')`);
await sleep(400);
const ai = await text('[data-testid=ai-status]');
console.log('ai-status:', ai);

if (port === '5180') {
  check('unconfigured: labelled non-AI, Compose disabled', ai.includes('Manual editing (non-AI)') && (await click('Compose')) === false);
  ws.close();
  process.exit(fails ? 1 : 0);
}
check('fixture provider labelled as not AI', ai.includes('FIXTURE') && ai.includes('not AI'));

// Lock P02 via inventory select + Lock
await ev(`document.querySelector('[aria-label="Select P02"]').click()`);
await sleep(50);
await click('Lock'); await sleep(50);
const lockedBefore = await text('[data-testid=selection-status]');
check('P02 locked', lockedBefore.endsWith('locked'), lockedBefore);
const snapshot = () => ev(`document.querySelector('[data-testid=selection-status]').textContent`);

// Empty goal -> error, no request
await click('Compose'); await sleep(50);
check('empty goal rejected', (await text('[role=alert]')).includes('Describe'));

// Compose with goal
await ev(`(()=>{const i=document.querySelector('input[placeholder]');const s=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;s.call(i,'a bird in flight');i.dispatchEvent(new Event('input',{bubbles:true}));})()`);
await click('Compose');
const got = await waitFor(`!!document.querySelector('[data-testid=proposal]')`);
const ptxt = await text('[data-testid=proposal] p');
check('proposal preview shown and labelled FIXTURE / NOT AI', got && ptxt.includes('FIXTURE') && ptxt.includes('NOT AI'), ptxt);
check('current artwork unchanged before accept', (await snapshot()) === lockedBefore);
const undoBefore = await ev(`[...document.querySelectorAll('button')].find(b=>b.textContent.startsWith('Undo')).textContent`);

// Discard keeps artwork
await click('Discard proposal'); await sleep(50);
check('discard removes preview', !(await ev(`!!document.querySelector('[data-testid=proposal]')`)));

// Recompose and accept
await click('Compose');
await waitFor(`!!document.querySelector('[data-testid=proposal]')`);
await click('Accept proposal'); await sleep(100);
const undoAfter = await ev(`[...document.querySelectorAll('button')].find(b=>b.textContent.startsWith('Undo')).textContent`);
check('accept adds an undo snapshot', undoBefore !== undoAfter, `${undoBefore} -> ${undoAfter}`);
await ev(`document.querySelector('[aria-label="Select P02"]').click()`); await sleep(50);
check('locked P02 identical after accepted recomposition', (await snapshot()) === lockedBefore, await snapshot());
await ev(`document.querySelector('[aria-label="Select P01"]').click()`); await sleep(50);
const p01 = await snapshot();
console.log('P01 after accept:', p01);

// Second recomposition keeps lock exactly
await click('Compose');
await waitFor(`!!document.querySelector('[data-testid=proposal]')`);
await click('Accept proposal'); await sleep(100);
await ev(`document.querySelector('[aria-label="Select P02"]').click()`); await sleep(50);
check('second recomposition preserves lock', (await snapshot()) === lockedBefore);

await sleep(200);
const shot = await send('Page.captureScreenshot', { format: 'png' });
writeFileSync(shotPath, Buffer.from(shot.result.data, 'base64'));

// Undo accept
await click('Undo'); await sleep(50);
await ev(`document.querySelector('[aria-label="Select P01"]').click()`); await sleep(50);
check('undo returns to first accepted composition', (await snapshot()) === p01);

// Exports
await click('Export artwork PNG');
await waitFor(`!!document.querySelector('[data-testid=export-status]')`);
await click('Export assembly guide');
await sleep(1500);
const files = readdirSync(DL);
console.log('downloads:', files);
const dims = (f) => { const b = readFileSync(`${DL}/${f}`); return [b.readUInt32BE(16), b.readUInt32BE(20)]; };
check('artwork PNG exported at native resolution', files.includes('offcut-artwork.png') && dims('offcut-artwork.png').join('x') === '1600x1200', files.includes('offcut-artwork.png') ? dims('offcut-artwork.png').join('x') : '');
check('assembly guide PNG exported', files.includes('offcut-assembly-guide.png'), files.includes('offcut-assembly-guide.png') ? dims('offcut-assembly-guide.png').join('x') : '');

// Empty artwork: remove every unlocked piece, unlock P02, remove it -> export disabled
await ev(`document.querySelector('[aria-label="Select P02"]').click()`); await sleep(30);
await click('Unlock'); await sleep(30);
for (const pid of ['P01', 'P02', 'P03', 'P04', 'P05', 'P06']) {
  await ev(`document.querySelector('[aria-label="Select ${pid}"]').click()`); await sleep(30);
  await click('Remove from artboard'); await sleep(30);
}
check('empty artboard disables export', (await click('Export artwork PNG')) === false);

console.log('console/exceptions:', logs.length ? logs : 'none');
ws.close();
process.exit(fails ? 1 : 0);
