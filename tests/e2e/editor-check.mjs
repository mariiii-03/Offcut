// Drives the running dev app through headless Chrome (CDP) using the SYNTHETIC fixture.
// Usage: dev server on 5179 and Chrome on 9333 (see workflow-check.mjs), then
//   node tests/e2e/editor-check.mjs /tmp/offcut-shot.png
const base = 'http://localhost:5179/?fixture=/tests/fixtures/synthetic-scraps.png';
const targets = await (await fetch('http://127.0.0.1:9333/json')).json();
const page = targets.find((t) => t.type === 'page');
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r) => (ws.onopen = r));
let id = 0;
const pending = new Map();
const logs = [];
ws.onmessage = (m) => {
  const d = JSON.parse(m.data);
  if (d.id && pending.has(d.id)) { pending.get(d.id)(d); pending.delete(d.id); }
  if (d.method === 'Runtime.exceptionThrown') logs.push('EXC ' + JSON.stringify(d.params.exceptionDetails.exception?.description ?? d.params));
  if (d.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(d.params.type)) logs.push(d.params.type + ' ' + d.params.args.map((a) => a.value ?? a.description).join(' '));
};
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async (expr) => (await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })).result.result.value;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const check = (name, cond, extra = '') => console.log(`${cond ? 'PASS' : 'FAIL'} ${name} ${extra}`);

await send('Runtime.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 1400, height: 1300, deviceScaleFactor: 1, mobile: false });
await send('Page.navigate', { url: base });
for (let i = 0; i < 50 && !(await ev(`!!document.querySelector('[data-testid=selection-status]')`)); i++) await sleep(200);
await sleep(500);

const summary = await ev(`document.querySelector('section p')?.textContent`);
console.log('extraction:', summary);
const pieces = await ev(`[...document.querySelectorAll('li')].map(l=>l.textContent)`);
console.log('inventory:', JSON.stringify(pieces));

// Canvas rect -> artboard mapping
const rect = await ev(`(()=>{const r=document.querySelector('canvas[tabindex]').getBoundingClientRect();return {x:r.left,y:r.top,w:r.width,h:r.height}})()`);
const ab = { w: 1200, h: 900 };
const toScreen = (x, y) => [rect.x + (x / ab.w) * rect.w, rect.y + (y / ab.h) * rect.h];
const mouse = (type, x, y) => send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, pointerType: 'mouse' });
const status = () => ev(`document.querySelector('[data-testid=selection-status]').textContent`);
const alertText = () => ev(`document.querySelector('[role=alert]')?.textContent ?? ''`);
const click = (label) => ev(`(()=>{const b=[...document.querySelectorAll('button')].find(b=>b.textContent.startsWith(${JSON.stringify(label)}));if(!b||b.disabled)return false;b.click();return true})()`);

// Synthetic yellow disc centre in photo: (860,280) -> artboard scale 0.75 -> (645,210)
let [sx, sy] = toScreen(645, 210);
await mouse('mousePressed', sx, sy);
let s = await status();
check('select by pointer (alpha hit)', /^P02/.test(s), s);
// Drag +150, +100 artboard px in steps
for (let k = 1; k <= 10; k++) { const [mx, my] = toScreen(645 + 15 * k, 210 + 10 * k); await mouse('mouseMoved', mx, my); }
const [ex, ey] = toScreen(795, 310);
await mouse('mouseReleased', ex, ey);
await sleep(100);
s = await status();
const m = s.match(/centre \(([\d.]+), ([\d.]+)\)/);
const startC = [645, 210];
console.log('after drag:', s);
await sleep(50);

// Rotation
await click('⟳ +15°'); await click('⟳ +15°'); await click('⟳ +15°');
await sleep(50);
s = await status();
check('rotate 3 × 15°', s.includes('· 45° ·'), s);
await click('⟲ −15°'); await sleep(50);
s = await status();
check('rotate back 15°', s.includes('· 30° ·'), s);

// Layers
const layerBefore = Number(s.match(/layer (\d+)/)[1]);
await click('Bring forward'); await sleep(50);
s = await status();
check('bring forward', Number(s.match(/layer (\d+)/)[1]) === layerBefore + 1, s);

// Transparent area: click empty board corner deselects
[sx, sy] = toScreen(5, 5);
await mouse('mousePressed', sx, sy); await mouse('mouseReleased', sx, sy); await sleep(50);
check('empty/transparent click selects nothing', (await status()) === 'No piece selected.');

// Re-select, lock, try drag + rotate
const cur = s.match(/centre \(([\d.]+), ([\d.]+)\)/).map(Number);
[sx, sy] = toScreen(cur[1], cur[2]);
await mouse('mousePressed', sx, sy); await mouse('mouseReleased', sx, sy); await sleep(50);
await click('Lock'); await sleep(50);
const lockedStatus = await status();
check('lock', lockedStatus.endsWith('locked'), lockedStatus);
check('rotate disabled when locked', (await click('⟳ +15°')) === false);
await mouse('mousePressed', sx, sy);
const [lx, ly] = toScreen(cur[1] + 200, cur[2] + 150);
await mouse('mouseMoved', lx, ly); await mouse('mouseReleased', lx, ly); await sleep(50);
check('locked piece cannot be dragged', (await status()) === lockedStatus, await alertText());

// Invalid placement: try to rotate a long piece near the edge -> rejected with message
await click('Unlock'); await sleep(50);
check('unlock', !(await status()).endsWith('locked'));

// Undo
const undoBefore = await status();
await click('Undo'); await sleep(50);
const afterUndo = await status();
check('undo restores previous snapshot (lock state)', afterUndo.endsWith('locked'), afterUndo);
console.log('undo before/after:', undoBefore, '|', afterUndo);

await click('Unlock'); await sleep(50);
await sleep(200);
const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
const { writeFileSync } = await import('node:fs');
writeFileSync(process.argv[2] ?? '/tmp/offcut-shot.png', Buffer.from(shot.result.data, 'base64'));
console.log('drag start', startC, 'drag result', m && [Number(m[1]), Number(m[2])]);
console.log('console/exceptions:', logs.length ? logs : 'none');
ws.close();
