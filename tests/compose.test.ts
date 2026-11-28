// All model responses here are FIXTURES (mocked fetch). None are live inference.
import { describe, expect, it, vi } from 'vitest';
import {
  ComposeError,
  buildComposeRequest,
  buildPrompt,
  parseProposal,
  requestComposition,
  validateComposeRequest,
  type ComposeRequest,
} from '../src/core/compose';
import { createProject, layoutFromSource, toggleLock, type Placement, type Project } from '../src/core/layout';
import { compose, fixtureArrangement, loadAiConfig, AdapterError, type AiConfig } from '../server/ai/adapter';
import { composeHandler } from '../server/ai/plugin';
import { guideSteps, exportPixelScale } from '../src/core/export';
import { findObscured, alphaMaskFromRGBA } from '../src/core/render';
import type { Piece } from '../src/core/segment';

const piece = (id: string, x: number, y: number, width: number, height: number): Piece => ({
  id, png: '', width, height, sourceBounds: { x, y, width, height },
});
const PIECES = [piece('P01', 100, 100, 200, 100), piece('P02', 500, 120, 100, 300), piece('P03', 200, 400, 80, 80)];
const SHEET = 'data:image/png;base64,iVBORw0KGgo=';

function locked(): Project {
  const r = layoutFromSource(createProject(PIECES, 800, 600, 0.5), 1000, 800);
  if (!r.ok) throw new Error(r.error);
  const l = toggleLock(r.project, 'P02');
  if (!l.ok) throw new Error(l.error);
  return l.project;
}
const lockedPl = (p: Project) => ({ ...p.placements.find((x) => x.pieceId === 'P02')! });
function goodProposal(p: Project): { placements: Placement[] } {
  return {
    placements: [
      lockedPl(p),
      { pieceId: 'P01', cx: 300, cy: 300, angleDeg: 45, layer: 10 },
      { pieceId: 'P03', cx: 600, cy: 450, angleDeg: 90, layer: 11 },
    ],
  };
}

describe('parseProposal (independent validation)', () => {
  const p = locked();
  const err = (raw: unknown) => {
    const r = parseProposal(raw, p);
    return r.ok ? '' : r.error;
  };

  it('accepts a valid proposal and preserves pieces, scale and locks', () => {
    const r = parseProposal(goodProposal(p), p);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.project.pieces).toBe(p.pieces);
    expect(r.project.sharedScale).toBe(0.5);
    expect(r.project.lockedIds).toEqual(['P02']);
    expect(r.project.placements.find((x) => x.pieceId === 'P02')).toEqual(lockedPl(p));
  });

  it('accepts JSON text, including a fenced block, and normalises angles', () => {
    const g = goodProposal(p);
    g.placements[1].angleDeg = -15;
    const r = parseProposal('```json\n' + JSON.stringify(g) + '\n```', p);
    expect(r.ok && r.project.placements[1].angleDeg).toBe(345);
  });

  it('omitted unlocked pieces stay in the inventory', () => {
    const r = parseProposal({ placements: [lockedPl(p), { pieceId: 'P01', cx: 300, cy: 300, angleDeg: 0, layer: 9 }] }, p);
    expect(r.ok && r.project.placements.map((x) => x.pieceId).sort()).toEqual(['P01', 'P02']);
  });

  it('rejects malformed responses', () => {
    expect(err('not json')).toMatch(/not valid JSON/);
    expect(err('{"placements": [')).toMatch(/not valid JSON/);
    expect(err(null)).toMatch(/placements/);
    expect(err({ layout: [] })).toMatch(/placements/);
    expect(err({ placements: [] })).toMatch(/at least one/);
    expect(err({ placements: ['x'] })).toMatch(/must be an object/);
    expect(err({ placements: [{ ...lockedPl(p), pieceId: 7 }] })).toMatch(/pieceId must be a string/);
  });

  it('rejects unknown and duplicate IDs', () => {
    const g = goodProposal(p);
    expect(err({ placements: [...g.placements, { pieceId: 'P99', cx: 1, cy: 1, angleDeg: 0, layer: 50 }] })).toMatch(/Unknown piece ID "P99"/);
    expect(err({ placements: [...g.placements, { ...g.placements[1], layer: 50 }] })).toMatch(/Duplicate placement/);
  });

  it('rejects non-finite values, invalid layers, off-step angles and extra transforms', () => {
    const with1 = (patch: Record<string, unknown>) => {
      const g = goodProposal(p) as unknown as { placements: Record<string, unknown>[] };
      g.placements[1] = { ...g.placements[1], ...patch };
      return err(g);
    };
    expect(with1({ cx: null })).toMatch(/finite/);
    expect(with1({ cy: 'NaN' })).toMatch(/finite/);
    expect(with1({ layer: 2.5 })).toMatch(/integer/);
    expect(with1({ layer: 11 })).toMatch(/Layer 11 is used more than once/);
    expect(with1({ angleDeg: 20 })).toMatch(/multiple of 15/);
    expect(with1({ scale: 2 })).toMatch(/unsupported transform fields scale/);
    expect(with1({ flipX: true })).toMatch(/unsupported transform fields flipX/);
    expect(err({ ...goodProposal(p), note: 'hi' })).toMatch(/Unsupported top-level/);
  });

  it('rejects out-of-bounds placements', () => {
    const g = goodProposal(p);
    g.placements[1].cx = 790;
    expect(err(g)).toMatch(/outside the artboard/);
  });

  it('rejects modified or missing locks', () => {
    const moved = goodProposal(p);
    moved.placements[0].cx += 0.5;
    expect(err(moved)).toMatch(/Locked piece P02/);
    const rotated = goodProposal(p);
    rotated.placements[0].angleDeg = 15;
    expect(err(rotated)).toMatch(/Locked piece P02/);
    const relayered = goodProposal(p);
    relayered.placements[0].layer = 99;
    expect(err(relayered)).toMatch(/Locked piece P02/);
    const missing = goodProposal(p);
    missing.placements.shift();
    expect(err(missing)).toMatch(/Locked piece P02/);
  });
});

describe('request building', () => {
  const p = locked();
  const req = buildComposeRequest(p, '  a bird in flight  ', SHEET);

  it('sends scaled sizes, artboard, goal, current layout and locks', () => {
    expect(req.goal).toBe('a bird in flight');
    expect(req.pieces[0]).toEqual({ id: 'P01', width: 100, height: 50 });
    expect(req.lockedIds).toEqual(['P02']);
    expect(validateComposeRequest(req)).toEqual([]);
    const prompt = buildPrompt(req);
    expect(prompt).toContain('800 x 600');
    expect(prompt).toContain('LOCKED placements');
    expect(prompt).toContain(JSON.stringify([lockedPl(p)]));
  });

  it('rejects malformed requests', () => {
    expect(validateComposeRequest(null)).not.toEqual([]);
    expect(validateComposeRequest({ ...req, goal: '' })).not.toEqual([]);
    expect(validateComposeRequest({ ...req, contactSheet: 'http://x' })).not.toEqual([]);
    expect(validateComposeRequest({ ...req, canvasWidth: -1 })).not.toEqual([]);
  });
});

describe('server adapter (mocked providers, fixture responses)', () => {
  const p = locked();
  const req: ComposeRequest = buildComposeRequest(p, 'a bird', SHEET);
  const proposal = goodProposal(p);
  const anthropic: AiConfig = { provider: 'anthropic', model: 'test-model', apiKey: 'sk-secret-123', timeoutMs: 200 };
  const openai: AiConfig = { ...anthropic, provider: 'openai' };
  const jsonRes = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

  it('loads config from env and refuses incomplete config', () => {
    expect(loadAiConfig({})).toHaveProperty('error');
    expect(loadAiConfig({ OFFCUT_AI_PROVIDER: 'anthropic', OFFCUT_AI_MODEL: 'm' })).toHaveProperty('error');
    expect(loadAiConfig({ OFFCUT_AI_PROVIDER: 'other' })).toHaveProperty('error');
    expect(loadAiConfig({ OFFCUT_AI_PROVIDER: 'openai', OFFCUT_AI_MODEL: 'm', OFFCUT_AI_API_KEY: 'k' })).toMatchObject({ provider: 'openai', model: 'm' });
    expect(loadAiConfig({ OFFCUT_AI_PROVIDER: 'fixture' })).toMatchObject({ provider: 'fixture' });
  });

  it('anthropic: sends image + prompt with a forced tool and returns validated placements', async () => {
    const f = vi.fn(async (_url: string, init: RequestInit) => {
      const b = JSON.parse(String(init.body));
      expect(b.tool_choice).toEqual({ type: 'tool', name: 'submit_layout' });
      expect(b.messages[0].content[0].type).toBe('image');
      expect((init.headers as Record<string, string>)['x-api-key']).toBe('sk-secret-123');
      return jsonRes({ content: [{ type: 'tool_use', name: 'submit_layout', input: proposal }] });
    });
    const out = await compose(req, anthropic, f as unknown as typeof fetch);
    expect(f).toHaveBeenCalledTimes(1);
    expect(out.source).toBe('live');
    expect(out.placements).toHaveLength(3);
  });

  it('openai: uses strict json_schema and parses message content', async () => {
    const f = vi.fn(async (url: string, init: RequestInit) => {
      expect(url).toMatch(/chat\/completions$/);
      expect(JSON.parse(String(init.body)).response_format.json_schema.strict).toBe(true);
      return jsonRes({ choices: [{ message: { content: JSON.stringify(proposal) } }] });
    });
    const out = await compose(req, openai, f as unknown as typeof fetch);
    expect(out.placements.map((x) => x.pieceId)).toEqual(['P02', 'P01', 'P03']);
  });

  it('rejects invalid model output with 422 and makes no retry', async () => {
    const bad = { placements: [{ ...proposal.placements[0], cx: 1 }] };
    const f = vi.fn(async () => jsonRes({ content: [{ type: 'tool_use', input: bad }] }));
    await expect(compose(req, anthropic, f as unknown as typeof fetch)).rejects.toMatchObject({ status: 422, code: 'INVALID_PROPOSAL' });
    expect(f).toHaveBeenCalledTimes(1);
    const g = vi.fn(async () => jsonRes({ choices: [{ message: { content: 'Sure! Here is a bird.' } }] }));
    await expect(compose(req, openai, g as unknown as typeof fetch)).rejects.toMatchObject({ code: 'INVALID_PROPOSAL' });
  });

  it('times out and never leaks the API key in errors', async () => {
    const hang = vi.fn((_u: string, init: RequestInit) => new Promise<Response>((_, rej) => {
      init.signal?.addEventListener('abort', () => rej(new Error('aborted')));
    }));
    await expect(compose(req, anthropic, hang as unknown as typeof fetch)).rejects.toMatchObject({ status: 504, code: 'TIMEOUT' });
    const echo = vi.fn(async () => new Response('invalid key sk-secret-123', { status: 401 }));
    const e = (await compose(req, anthropic, echo as unknown as typeof fetch).catch((x) => x)) as AdapterError;
    expect(e).toBeInstanceOf(AdapterError);
    expect(e.message).not.toContain('sk-secret-123');
    expect(e.message).toContain('[redacted]');
  });

  it('fixture provider preserves locks and is labelled as fixture', async () => {
    const out = await compose(req, { provider: 'fixture', model: 'fixture (not AI)', apiKey: '', timeoutMs: 100 });
    expect(out.source).toBe('fixture');
    expect(out.placements.find((x) => x.pieceId === 'P02')).toEqual(lockedPl(p));
    expect(parseProposal(fixtureArrangement(req), p).ok).toBe(true);
  });

  it('HTTP handler: 503 when unconfigured, status GET has no secrets, 400 on bad JSON', async () => {
    const run = async (env: Record<string, string>, method: string, body?: string) => {
      let status = 0, out = '';
      const req = {
        method,
        url: '/api/compose',
        async *[Symbol.asyncIterator]() { if (body) yield new TextEncoder().encode(body); },
      };
      const res = { statusCode: 0, setHeader() {}, end(b: string) { status = this.statusCode; out = b; } };
      await composeHandler(env)(req, res, () => {});
      return { status, body: JSON.parse(out) };
    };
    expect(await run({}, 'POST', '{}')).toMatchObject({ status: 503, body: { code: 'NOT_CONFIGURED' } });
    const env = { OFFCUT_AI_PROVIDER: 'anthropic', OFFCUT_AI_MODEL: 'm', OFFCUT_AI_API_KEY: 'sk-secret-123' };
    const st = await run(env, 'GET');
    expect(st.body).toEqual({ configured: true, source: 'live' });
    expect(JSON.stringify(st.body)).not.toContain('sk-secret');
    expect(await run(env, 'POST', '{oops')).toMatchObject({ status: 400, body: { code: 'BAD_REQUEST' } });
    const fx = await run({ OFFCUT_AI_PROVIDER: 'fixture' }, 'POST', JSON.stringify(req));
    expect(fx).toMatchObject({ status: 200, body: { source: 'fixture' } });
  });
});

describe('browser client', () => {
  const req = buildComposeRequest(locked(), 'a bird', SHEET);

  it('times out, cancels and maps server errors without retrying', async () => {
    const hang = vi.fn((_u: RequestInfo | URL, init?: RequestInit) => new Promise<Response>((_, rej) => {
      init?.signal?.addEventListener('abort', () => rej(new DOMException('aborted', 'AbortError')));
    }));
    await expect(requestComposition(req, { fetchImpl: hang as typeof fetch, timeoutMs: 30 })).rejects.toMatchObject({ code: 'TIMEOUT' });
    expect(hang).toHaveBeenCalledTimes(1);

    const ctl = new AbortController();
    const pending = requestComposition(req, { fetchImpl: hang as typeof fetch, signal: ctl.signal, timeoutMs: 5000 });
    ctl.abort();
    await expect(pending).rejects.toMatchObject({ code: 'CANCELLED' });

    const notCfg = vi.fn(async () => new Response(JSON.stringify({ code: 'NOT_CONFIGURED', error: 'no key' }), { status: 503 }));
    await expect(requestComposition(req, { fetchImpl: notCfg as typeof fetch })).rejects.toBeInstanceOf(ComposeError);
    await expect(requestComposition(req, { fetchImpl: notCfg as typeof fetch })).rejects.toMatchObject({ code: 'NOT_CONFIGURED' });

    const malformed = vi.fn(async () => new Response(JSON.stringify({ source: 'magic', placements: 3 })));
    await expect(requestComposition(req, { fetchImpl: malformed as typeof fetch })).rejects.toMatchObject({ code: 'UPSTREAM' });
  });
});

describe('export helpers', () => {
  it('numbers guide steps bottom-to-top with relative positions', () => {
    const p = locked();
    const steps = guideSteps(p);
    expect(steps.map((s) => s.step)).toEqual([1, 2, 3]);
    expect(steps.map((s) => s.layer)).toEqual([1, 2, 3]);
    expect(steps[0]).toMatchObject({ pieceId: 'P01', xPct: (250 / 800) * 100, widthPct: (100 / 800) * 100 });
  });

  it('exports at native photo resolution, capped', () => {
    const p = locked();
    expect(exportPixelScale(p)).toBe(2);
    expect(exportPixelScale({ ...p, sharedScale: 0.001 })).toBeCloseTo(8192 / 800, 9);
  });

  it('detects fully obscured pieces', () => {
    const p = locked();
    const solid = (w: number, h: number) => alphaMaskFromRGBA({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4).fill(255) });
    const masks = new Map([['P01', solid(200, 100)], ['P02', solid(100, 300)], ['P03', solid(80, 80)]]);
    expect(findObscured(p, masks)).toEqual([]);
    const hidden = { ...p, placements: p.placements.map((x) => (x.pieceId === 'P03' ? { ...x, cx: 250, cy: 175, layer: 0 } : x)) };
    expect(findObscured(hidden, masks)).toEqual(['P03']);
  });
});
