/**
 * Minimal server-side multimodal inference adapter.
 * Credentials are read from server env only (never VITE_-prefixed, never sent
 * to the browser, never logged or echoed in errors).
 *
 * Providers:
 *   anthropic : Messages API with a forced tool call for structured output.
 *   openai    : Chat Completions with a strict JSON schema response format.
 *   fixture   : deterministic, offline arrangement for testing. Responses are
 *               labelled source:"fixture" and are NOT AI output.
 */
import {
  PROPOSAL_JSON_SCHEMA,
  buildPrompt,
  extractJson,
  parseProposal,
  projectFromRequest,
  validateComposeRequest,
  type ComposeRequest,
  type ComposeResponse,
} from '../../src/core/compose';
import { clampCenter, rotatedHalfExtents, type Placement } from '../../src/core/layout';

export type Provider = 'anthropic' | 'openai' | 'fixture';

export interface AiConfig {
  provider: Provider;
  model: string;
  apiKey: string;
  baseUrl?: string;
  timeoutMs: number;
}

export type AdapterErrorCode = 'NOT_CONFIGURED' | 'BAD_REQUEST' | 'TIMEOUT' | 'UPSTREAM' | 'INVALID_PROPOSAL';

export class AdapterError extends Error {
  readonly status: number;
  readonly code: AdapterErrorCode;
  constructor(status: number, code: AdapterErrorCode, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export const DEFAULT_TIMEOUT_MS = 60_000;

export function loadAiConfig(env: Record<string, string | undefined>): AiConfig | { error: string } {
  const provider = (env.OFFCUT_AI_PROVIDER ?? '').trim().toLowerCase();
  if (!provider) return { error: 'AI is not configured (OFFCUT_AI_PROVIDER is unset).' };
  if (provider !== 'anthropic' && provider !== 'openai' && provider !== 'fixture') {
    return { error: `Unsupported OFFCUT_AI_PROVIDER "${provider}". Use anthropic, openai or fixture.` };
  }
  const timeout = Number(env.OFFCUT_AI_TIMEOUT_MS ?? DEFAULT_TIMEOUT_MS);
  const timeoutMs = Number.isFinite(timeout) && timeout > 0 ? Math.min(timeout, 300_000) : DEFAULT_TIMEOUT_MS;
  if (provider === 'fixture') return { provider, model: 'fixture (not AI)', apiKey: '', timeoutMs };
  const apiKey = (env.OFFCUT_AI_API_KEY ?? '').trim();
  const model = (env.OFFCUT_AI_MODEL ?? '').trim();
  if (!apiKey) return { error: 'AI is not configured (OFFCUT_AI_API_KEY is unset).' };
  if (!model) return { error: 'AI is not configured (OFFCUT_AI_MODEL is unset).' };
  const baseUrl = env.OFFCUT_AI_BASE_URL?.trim() || undefined;
  return { provider, model, apiKey, baseUrl, timeoutMs };
}

function redact(text: string, secret: string): string {
  const t = text.slice(0, 300);
  return secret ? t.split(secret).join('[redacted]') : t;
}

async function postJson(
  url: string,
  headers: Record<string, string>,
  body: unknown,
  cfg: AiConfig,
  fetchImpl: typeof fetch,
): Promise<unknown> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), cfg.timeoutMs);
  let res: Response;
  try {
    res = await fetchImpl(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
      signal: ctl.signal,
    });
    const text = await res.text();
    if (!res.ok) {
      throw new AdapterError(502, 'UPSTREAM', `Model provider returned HTTP ${res.status}: ${redact(text, cfg.apiKey)}`);
    }
    try {
      return JSON.parse(text);
    } catch {
      throw new AdapterError(502, 'UPSTREAM', 'Model provider returned non-JSON.');
    }
  } catch (e) {
    if (e instanceof AdapterError) throw e;
    if (ctl.signal.aborted) {
      throw new AdapterError(504, 'TIMEOUT', `Model did not respond within ${Math.round(cfg.timeoutMs / 1000)} s.`);
    }
    throw new AdapterError(502, 'UPSTREAM', `Could not reach the model provider: ${redact(String(e), cfg.apiKey)}`);
  } finally {
    clearTimeout(timer);
  }
}

function pngBase64(dataUrl: string): string {
  return dataUrl.slice(dataUrl.indexOf(',') + 1);
}

async function callAnthropic(req: ComposeRequest, cfg: AiConfig, fetchImpl: typeof fetch): Promise<unknown> {
  const url = `${(cfg.baseUrl ?? 'https://api.anthropic.com').replace(/\/$/, '')}/v1/messages`;
  const body = {
    model: cfg.model,
    max_tokens: 4096,
    tools: [
      {
        name: 'submit_layout',
        description: 'Submit the collage placements.',
        input_schema: PROPOSAL_JSON_SCHEMA,
      },
    ],
    tool_choice: { type: 'tool', name: 'submit_layout' },
    messages: [
      {
        role: 'user',
        content: [
          { type: 'image', source: { type: 'base64', media_type: 'image/png', data: pngBase64(req.contactSheet) } },
          { type: 'text', text: buildPrompt(req) },
        ],
      },
    ],
  };
  const res = (await postJson(url, { 'x-api-key': cfg.apiKey, 'anthropic-version': '2023-06-01' }, body, cfg, fetchImpl)) as {
    content?: { type: string; input?: unknown; text?: string }[];
  };
  const tool = res.content?.find((c) => c.type === 'tool_use');
  if (tool) return tool.input;
  const text = res.content?.find((c) => c.type === 'text')?.text;
  if (text) return extractJson(text);
  throw new AdapterError(502, 'INVALID_PROPOSAL', 'Model returned no placements.');
}

async function callOpenAI(req: ComposeRequest, cfg: AiConfig, fetchImpl: typeof fetch): Promise<unknown> {
  const url = `${(cfg.baseUrl ?? 'https://api.openai.com/v1').replace(/\/$/, '')}/chat/completions`;
  const body = {
    model: cfg.model,
    messages: [
      {
        role: 'user',
        content: [
          { type: 'text', text: buildPrompt(req) },
          { type: 'image_url', image_url: { url: req.contactSheet } },
        ],
      },
    ],
    response_format: { type: 'json_schema', json_schema: { name: 'layout', strict: true, schema: PROPOSAL_JSON_SCHEMA } },
  };
  const res = (await postJson(url, { authorization: `Bearer ${cfg.apiKey}` }, body, cfg, fetchImpl)) as {
    choices?: { message?: { content?: string | null; refusal?: string | null } }[];
  };
  const msg = res.choices?.[0]?.message;
  if (msg?.refusal) throw new AdapterError(502, 'INVALID_PROPOSAL', `Model refused: ${msg.refusal.slice(0, 200)}`);
  if (!msg?.content) throw new AdapterError(502, 'INVALID_PROPOSAL', 'Model returned no placements.');
  try {
    return extractJson(msg.content);
  } catch (e) {
    throw new AdapterError(502, 'INVALID_PROPOSAL', (e as Error).message);
  }
}

/** Deterministic offline arrangement: locked pieces unchanged, others on a ring around the centre. */
export function fixtureArrangement(req: ComposeRequest): { placements: Placement[] } {
  const project = projectFromRequest(req);
  const locked = req.placements.filter((p) => req.lockedIds.includes(p.pieceId));
  const free = req.pieces.filter((p) => !req.lockedIds.includes(p.id));
  let layer = req.placements.reduce((m, p) => Math.max(m, p.layer), 0);
  const r = Math.min(req.canvasWidth, req.canvasHeight) * 0.3;
  const out: Placement[] = locked.map((p) => ({ ...p }));
  free.forEach((p, i) => {
    const t = (i / Math.max(1, free.length)) * Math.PI * 2 - Math.PI / 2;
    const angleDeg = (i * 30) % 360;
    const { hx, hy } = rotatedHalfExtents(p.width, p.height, angleDeg);
    if (hx * 2 > req.canvasWidth || hy * 2 > req.canvasHeight) return;
    const c = clampCenter(project, p.id, req.canvasWidth / 2 + r * Math.cos(t), req.canvasHeight / 2 + r * Math.sin(t), angleDeg);
    if (c) out.push({ pieceId: p.id, cx: c.cx, cy: c.cy, angleDeg, layer: ++layer });
  });
  return { placements: out };
}

/** Validate the request, make exactly one provider call, validate the proposal. */
export async function compose(
  body: unknown,
  cfg: AiConfig,
  fetchImpl: typeof fetch = fetch,
): Promise<ComposeResponse> {
  const reqErrors = validateComposeRequest(body);
  if (reqErrors.length) throw new AdapterError(400, 'BAD_REQUEST', reqErrors.join(' '));
  const req = body as ComposeRequest;
  const raw =
    cfg.provider === 'fixture'
      ? fixtureArrangement(req)
      : cfg.provider === 'anthropic'
        ? await callAnthropic(req, cfg, fetchImpl)
        : await callOpenAI(req, cfg, fetchImpl);
  const checked = parseProposal(raw, projectFromRequest(req));
  if (!checked.ok) throw new AdapterError(422, 'INVALID_PROPOSAL', `Rejected model proposal: ${checked.error}`);
  return {
    source: cfg.provider === 'fixture' ? 'fixture' : 'live',
    model: cfg.model,
    placements: checked.project.placements,
  };
}
