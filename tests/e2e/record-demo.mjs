// Records a silent demo of the ACTUAL running app via Chrome screencast frames + FFmpeg.
// The recorder injects only presentation overlays (cursor dot, captions, and a viewer for the
// exported files); it never changes app state except through real pointer/keyboard input.
// Inputs: SYNTHETIC generated images unless real photos are passed. Composition: whatever the
// server is configured with (FIXTURE = NOT AI). Usage:
//   env OFFCUT_AI_PROVIDER=fixture npx vite --port 5179 --strictPort
//   google-chrome --headless=new --remote-debugging-port=9333 --user-data-dir=/tmp/offcut-chrome --hide-scrollbars about:blank
//   node tests/e2e/record-demo.mjs demo/OFFCUT_Demo.mp4 [photoA] [photoB-for-failure]
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { connect, sleep as rawSleep } from './cdp.mjs';

// Pause multiplier so the silent footage leaves room for narration (target ~3 min).
const PACE = Number(process.env.PACE ?? 1.75);
const sleep = (ms) => rawSleep(ms * PACE);

const OUT = resolve(process.argv[2] ?? 'demo/OFFCUT_Demo.mp4');
const PHOTO = resolve(process.argv[3] ?? 'tests/fixtures/synthetic-scraps.png');
const BAD = resolve(process.argv[4] ?? 'tests/fixtures/synthetic-scraps-edge.png');
const SYNTH = /synthetic/i.test(PHOTO);
const FRAMES = '/tmp/offcut-frames';
const DL = '/tmp/offcut-demo-dl';
const SHOTS = resolve('demo/screenshots');
for (const d of [FRAMES, DL]) {
  rmSync(d, { recursive: true, force: true });
  mkdirSync(d, { recursive: true });
}
mkdirSync(SHOTS, { recursive: true });

const p = await connect();
await p.viewport(1600, 900);
await p.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: DL });
await p.send('Page.setInterceptFileChooserDialog', { enabled: true });
await p.goto('http://localhost:5179/');
await sleep(500);

// ---- presentation overlays (outside #root) ----
await p.ev(`(()=>{
  const s=document.createElement('style');s.textContent=\`
  #rec-cursor{position:fixed;z-index:99999;width:18px;height:18px;margin:-9px 0 0 -9px;border-radius:50%;background:rgba(255,255,255,.9);border:2px solid #8b5cf6;box-shadow:0 0 0 4px rgba(139,92,246,.25);pointer-events:none;transition:transform .08s}
  #rec-cursor.down{transform:scale(.7);background:#a78bfa}
  #rec-cap{position:fixed;z-index:99998;left:905px;top:5px;transform:translateX(-50%);width:max-content;max-width:560px;padding:6px 14px;border-radius:10px;background:rgba(10,10,14,.88);border:1px solid #3a3550;color:#fff;font:600 14px/1.3 Inter,system-ui,sans-serif;text-align:center;pointer-events:none;opacity:0;transition:opacity .25s}
  #rec-cap small{display:block;font-weight:400;color:#c9c3dd;font-size:12px;margin-top:1px}
  #rec-view{position:fixed;inset:0;z-index:99997;background:rgba(10,10,14,.94);display:none;align-items:center;justify-content:center;gap:28px;padding:80px 40px 30px}
  #rec-view figure{margin:0;display:flex;flex-direction:column;gap:8px;align-items:center;color:#ddd;font:14px Inter,system-ui,sans-serif}
  #rec-view img{max-height:calc(100vh - 190px);max-width:46vw;border-radius:6px;box-shadow:0 10px 40px #000}\`;
  document.head.appendChild(s);
  const c=document.createElement('div');c.id='rec-cursor';document.body.appendChild(c);
  const cap=document.createElement('div');cap.id='rec-cap';document.body.appendChild(cap);
  const v=document.createElement('div');v.id='rec-view';document.body.appendChild(v);
  addEventListener('mousemove',e=>{c.style.left=e.clientX+'px';c.style.top=e.clientY+'px'},true);
  addEventListener('mousedown',()=>c.classList.add('down'),true);
  addEventListener('mouseup',()=>c.classList.remove('down'),true);
})()`);
const caption = (t, sub = '') =>
  p.ev(`(()=>{const c=document.getElementById('rec-cap');c.innerHTML=${JSON.stringify(t)}+(${JSON.stringify(sub)}?'<small>'+${JSON.stringify(sub)}+'</small>':'');c.style.opacity=${t ? 1 : 0}})()`);
const status = () => p.text('[data-testid=selection-status]');

// ---- screencast capture ----
const frames = [];
p.on('Page.screencastFrame', (e) => {
  const f = `${FRAMES}/f${String(frames.length).padStart(5, '0')}.jpg`;
  writeFileSync(f, Buffer.from(e.data, 'base64'));
  frames.push({ f, t: e.metadata.timestamp });
  p.send('Page.screencastFrameAck', { sessionId: e.sessionId });
});
await p.send('Page.startScreencast', { format: 'jpeg', quality: 88, maxWidth: 1600, maxHeight: 900, everyNthFrame: 1 });
const t0 = Date.now();
const mark = (label) => console.log(`${((Date.now() - t0) / 1000).toFixed(1).padStart(6)}s  ${label}`);
const glide = { steps: 28, delay: 14 };
const art = async (x, y) => {
  const ab = await p.artboard();
  return [ab.x + (x / 1200) * ab.w, ab.y + (y / 900) * ab.h];
};
async function dragPiece(fx, fy, tx, ty) {
  const [a, b] = await art(fx, fy);
  const [c, d] = await art(tx, ty);
  await p.move(a, b, glide);
  await sleep(250);
  await p.down();
  await p.move(c, d, { steps: 60, delay: 18 });
  await p.up();
  await sleep(500);
}
async function pick(id) {
  const b = await p.ev(`(()=>{const r=document.querySelector('[aria-label="Select ${id}"]').getBoundingClientRect();return [r.left+r.width/2,r.top+r.height/2]})()`);
  await p.clickAt(b[0], b[1], glide);
  await sleep(500);
}
async function importVia(file) {
  const b = await p.find('Import photo', 'label.btn');
  await p.move(b.x, b.y, glide);
  await sleep(300);
  await p.down();
  await p.up();
  await sleep(300);
  await p.upload('input[type=file]', file);
}

// 0:00 intro (empty state)
mark('intro');
await caption('OFFCUT: arrange real paper scraps, then rebuild the collage by hand', SYNTH ? 'Recorded live in the running app. Input: SYNTHETIC generated test image (no real photo supplied).' : 'Recorded live in the running app with a real photo.');
await p.move(800, 420, { steps: 40, delay: 20 });
await sleep(5000);
await p.move(700, 520, { steps: 30, delay: 20 });
await sleep(4500);

// 0:10 import + extraction
mark('import');
await caption('1 · Import an overhead photo of separated scraps');
await importVia(PHOTO);
await p.waitFor(`!!document.querySelector('canvas.artboard')`);
await sleep(1500);
await caption('2 · Extraction: background removed, each piece is a transparent cutout', 'Stable IDs, original shape, texture, colour and relative size');
await p.move(110, 360, { steps: 35, delay: 20 });
await sleep(3500);
await p.move(110, 470, { steps: 20, delay: 20 });
await sleep(3000);
await caption('The materials tray holds the actual cutouts (P01–P06)', 'Synthetic image: these scraps are generated, not photographed');
for (const x of [280, 480, 680, 880]) {
  await p.move(x, 815, { steps: 18, delay: 18 });
  await sleep(900);
}
await sleep(2500);
await p.shot(`${SHOTS}/01-extraction-1600x900.png`);

// 0:35 manual editing
mark('edit');
await caption('3 · Creative studio: drag, rotate in 15° steps, change layers', 'One shared scale: pieces are never resized, recoloured, flipped or duplicated');
await dragPiece(645, 210, 640, 380);
await sleep(800);
for (let i = 0; i < 3; i++) {
  await p.click('Rotate +15°', glide);
  await sleep(700);
}
await p.click('Bring forward', glide);
await sleep(1200);
await dragPiece(250, 160, 470, 330);
await p.click('Rotate −15°', glide);
await sleep(700);
await p.click('Rotate −15°', glide);
await sleep(1200);
await dragPiece(1050, 720, 820, 520);
await sleep(800);
await p.click('Layers', { ...glide, sel: '[role=tab]' });
await caption('Layer order is explicit: unique integer layers, top first');
await sleep(3500);
await p.click('Edit', { ...glide, sel: '[role=tab]' });
await sleep(1500);
await p.shot(`${SHOTS}/02-editing-1600x900.png`);
const [ex, ey] = await art(30, 30);
await p.clickAt(ex, ey, glide);
await sleep(1200);

// 1:10 composition
mark('compose');
const ai = await p.text('[data-testid=ai-status]');
const fixture = ai.includes('FIXTURE');
await caption('4 · Compose: describe a goal; the model may only rearrange these pieces', fixture ? 'Live AI is NOT configured here. Output below is the labelled FIXTURE test arrangement, NOT AI.' : 'Live inference via the server-side adapter');
const ta = await p.ev(`(()=>{const r=document.querySelector('#goal').getBoundingClientRect();return [r.left+r.width/2,r.top+r.height/2]})()`);
await p.clickAt(ta[0], ta[1], glide);
await sleep(300);
await p.type('a bird in flight', 70);
await sleep(1200);
await p.click('Compose', glide);
await p.waitFor(`!!document.querySelector('[data-testid=proposal]') || !!document.querySelector('[role=alert]')`, 90000);
await sleep(600);
await caption('Validated proposal preview; the accepted artwork is untouched until you accept', fixture ? 'FIXTURE output: deterministic test arrangement, NOT AI' : '');
await sleep(5500);
await p.shot(`${SHOTS}/03-proposal-preview-1600x900.png`);
await p.click('Accept proposal', glide);
await sleep(2500);

// 1:40 lock + recompose
mark('lock');
await caption('5 · Lock a favourite piece, then recompose');
await pick('P02');
const before = await status();
await p.click('Lock piece', glide);
await sleep(1500);
const lockedStatus = await status();
await p.move(1430, 645, glide);
await sleep(1500);
await p.click('Compose', glide);
await p.waitFor(`!!document.querySelector('[data-testid=proposal]')`, 90000);
await sleep(800);
await caption('Other pieces move; locked P02 keeps its exact centre, angle and layer', fixture ? 'FIXTURE output, NOT AI' : '');
await sleep(4500);
await p.click('Accept proposal', glide);
await sleep(800);
await pick('P02');
const after = await status();
await caption('Locked P02 after recomposition', after);
await sleep(4500);
await p.shot(`${SHOTS}/04-locked-recompose-1600x900.png`);

// 2:05 export
mark('export');
await caption('6 · Export the clean artwork PNG and a numbered assembly guide', 'Both are drawn by the same renderer as the editor');
await p.click('Export menu', glide);
await sleep(900);
await p.click('Export artwork PNG', glide);
await sleep(1800);
await p.click('Export menu', glide);
await sleep(900);
await p.click('Export assembly guide', glide);
await sleep(2500);

// 2:15 failure handling
mark('failures');
await caption('7 · Failure handling: locked pieces refuse edits', 'Rotate (R) and move (arrow key) on locked P02 are rejected; its controls are disabled');
await pick('P02');
await sleep(800);
await p.press('r', 'KeyR', 'r');
await sleep(1800);
await p.press('ArrowRight', 'ArrowRight');
await sleep(1800);
const lockedAfterAttempts = await status();
console.log('locked after edit attempts:', lockedAfterAttempts);
await caption('Simulated outage: the compose request is refused (DevTools), the artwork stays unchanged');
p.on('Fetch.requestPaused', (e) => p.send('Fetch.failRequest', { requestId: e.requestId, errorReason: 'ConnectionRefused' }));
await p.send('Fetch.enable', { patterns: [{ urlPattern: '*/api/compose' }] });
await p.click('Compose', glide);
await sleep(3500);
await p.send('Fetch.disable');
await p.shot(`${SHOTS}/05-failure-network-1600x900.png`);
await caption('Unsupported photo: a scrap crosses the photo edge, so it is rejected', 'The current pieces and artwork are kept');
await importVia(BAD);
await p.waitFor(`(document.querySelector('[role=alert]')?.textContent ?? '').includes('PIECE_TOUCHES_EDGE')`);
await p.move(110, 300, glide);
await sleep(5000);
await p.shot(`${SHOTS}/06-failure-photo-1600x900.png`);

// 2:40 show the actual exported files
mark('results');
const dl = readdirSync(DL);
const b64 = (f) => 'data:image/png;base64,' + readFileSync(`${DL}/${f}`).toString('base64');
await p.ev(`(()=>{const v=document.getElementById('rec-view');v.innerHTML='<figure><img src="${b64('offcut-artwork.png')}"><figcaption>offcut-artwork.png (exported file)</figcaption></figure><figure><img src="${b64('offcut-assembly-guide.png')}"><figcaption>offcut-assembly-guide.png (exported file)</figcaption></figure>';v.style.display='flex'})()`);
await caption('The exported artwork and numbered assembly guide (actual files)', 'Relative sizes from photo coordinates; a reference guide, not a calibrated 1:1 template');
await p.move(1500, 860, glide);
await sleep(9000);
await p.shot(`${SHOTS}/07-exports-1600x900.png`);
await caption('OFFCUT · Create with what you already have', fixture ? 'Pending: real photos, live AI and a physical rebuild were not available for this recording.' : '');
await sleep(6000);
mark('end');
await p.send('Page.stopScreencast');
await sleep(300);
const end = Date.now() / 1000;
p.ws.close();

// ---- encode: variable frame durations -> constant 30 fps H.264 ----
let list = '';
for (let i = 0; i < frames.length; i++) {
  const dur = (i + 1 < frames.length ? frames[i + 1].t : end) - frames[i].t; // last frame holds until stop
  list += `file '${frames[i].f}'\nduration ${Math.max(dur, 0.001).toFixed(4)}\n`;
}
writeFileSync(`${FRAMES}/list.txt`, list);
mkdirSync(resolve(OUT, '..'), { recursive: true });
execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', `${FRAMES}/list.txt`,
  '-vf', `fps=30,scale=1600:900:flags=lanczos,tpad=stop_mode=clone:stop_duration=${Math.max(0, end - frames.at(-1).t).toFixed(2)},format=yuv420p`, '-c:v', 'libx264', '-preset', 'medium', '-crf', '20',
  '-movflags', '+faststart', '-an', OUT], { stdio: 'inherit' });
writeFileSync('/tmp/offcut-demo-facts.json', JSON.stringify({ frames: frames.length, wall: end - t0 / 1000, before, lockedStatus, after, downloads: dl, ai }, null, 2));
console.log(JSON.stringify({ frames: frames.length, before, lockedStatus, after, downloads: dl }));
