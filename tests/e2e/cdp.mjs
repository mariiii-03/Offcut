// Minimal Chrome DevTools Protocol helpers (Node 22 global WebSocket, no deps).
// Requires: google-chrome --headless=new --remote-debugging-port=9333 --user-data-dir=/tmp/offcut-chrome about:blank
import { writeFileSync } from 'node:fs';

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function connect({ port = 9333 } = {}) {
  const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
  const ws = new WebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl);
  await new Promise((r) => (ws.onopen = r));
  let id = 0;
  const pending = new Map();
  const listeners = new Map();
  const logs = [];
  ws.onmessage = (m) => {
    const d = JSON.parse(m.data);
    if (d.id && pending.has(d.id)) {
      pending.get(d.id)(d);
      pending.delete(d.id);
    }
    if (d.method === 'Runtime.exceptionThrown') logs.push('EXC ' + (d.params.exceptionDetails.exception?.description ?? ''));
    if (d.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(d.params.type)) {
      logs.push(d.params.type + ' ' + d.params.args.map((a) => a.value ?? a.description).join(' '));
    }
    listeners.get(d.method)?.(d.params);
  };
  const send = (method, params = {}) =>
    new Promise((r) => {
      const i = ++id;
      pending.set(i, r);
      ws.send(JSON.stringify({ id: i, method, params }));
    });
  const ev = async (expr) =>
    (await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })).result.result?.value;
  const on = (method, fn) => listeners.set(method, fn);
  await send('Runtime.enable');
  await send('Page.enable');
  await send('DOM.enable');

  let mouse = { x: 40, y: 40 };
  const page = {
    ws, send, ev, on, logs,
    async viewport(width, height) {
      await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    },
    async goto(url) {
      await send('Page.navigate', { url });
      await page.waitFor(`document.readyState === 'complete' && !!document.querySelector('.app')`);
    },
    async waitFor(expr, ms = 15000) {
      for (let t = 0; t < ms; t += 100) {
        if (await ev(expr)) return true;
        await sleep(100);
      }
      return false;
    },
    text: (sel) => ev(`document.querySelector(${JSON.stringify(sel)})?.textContent ?? ''`),
    /** Centre of the first enabled button/element whose aria-label or text starts with `label`. */
    async find(label, sel = 'button,summary,[role=switch],label.btn') {
      return ev(`(()=>{const L=${JSON.stringify(label)};const el=[...document.querySelectorAll(${JSON.stringify(sel)})].find(b=>{const a=(b.getAttribute('aria-label')||'').trim();const t=(b.textContent||'').trim();return a.startsWith(L)||t.startsWith(L)});if(!el)return null;const r=el.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2,disabled:!!el.disabled||el.getAttribute('aria-disabled')==='true',visible:r.width>0&&r.height>0}})()`);
    },
    async move(x, y, { steps = 1, delay = 0 } = {}) {
      const from = mouse;
      for (let i = 1; i <= steps; i++) {
        const t = i / steps;
        const e = t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2;
        mouse = { x: from.x + (x - from.x) * e, y: from.y + (y - from.y) * e };
        await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: mouse.x, y: mouse.y, buttons: page._down ? 1 : 0, button: page._down ? 'left' : 'none' });
        if (delay) await sleep(delay);
      }
    },
    async down() {
      page._down = true;
      await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: mouse.x, y: mouse.y, button: 'left', buttons: 1, clickCount: 1 });
    },
    async up() {
      page._down = false;
      await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: mouse.x, y: mouse.y, button: 'left', buttons: 0, clickCount: 1 });
    },
    async clickAt(x, y, opts = {}) {
      await page.move(x, y, opts);
      await page.down();
      await page.up();
    },
    /** Real pointer click on a control found by label. Returns false if missing or disabled. */
    async click(label, opts = {}) {
      const b = await page.find(label, opts.sel);
      if (!b || b.disabled || !b.visible) return false;
      await page.clickAt(b.x, b.y, opts);
      return true;
    },
    async press(key, code, text) {
      await send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, text, windowsVirtualKeyCode: key.length === 1 ? key.toUpperCase().charCodeAt(0) : undefined });
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code });
    },
    async type(text, delay = 0) {
      for (const ch of text) {
        await send('Input.insertText', { text: ch });
        if (delay) await sleep(delay);
      }
    },
    async upload(selector, file) {
      const { root } = (await send('DOM.getDocument', { depth: -1 })).result;
      const { nodeId } = (await send('DOM.querySelector', { nodeId: root.nodeId, selector })).result;
      await send('DOM.setFileInputFiles', { nodeId, files: [file] });
    },
    async shot(path) {
      const r = await send('Page.captureScreenshot', { format: 'png' });
      writeFileSync(path, Buffer.from(r.result.data, 'base64'));
    },
    /** Artboard px -> viewport px using the canvas rect. */
    async artboard() {
      return ev(`(()=>{const c=document.querySelector('canvas.artboard');const r=c.getBoundingClientRect();return {x:r.left,y:r.top,w:r.width,h:r.height}})()`);
    },
    get mouse() {
      return mouse;
    },
  };
  return page;
}

export function checker() {
  let fails = 0;
  const results = [];
  const check = (name, cond, extra = '') => {
    if (!cond) fails++;
    const line = `${cond ? 'PASS' : 'FAIL'} ${name}${extra ? ' — ' + extra : ''}`;
    results.push(line);
    console.log(line);
  };
  return { check, results, get fails() { return fails; } };
}
