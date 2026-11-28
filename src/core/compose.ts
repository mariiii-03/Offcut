/**
 * AI composition contract shared by the browser and the server adapter.
 * The model only proposes placements for known piece IDs. Every proposal is
 * validated here (server and client both call parseProposal) before it can be
 * previewed, and it never overwrites the accepted project unless the user accepts it.
 */
import { commitChange, getPiece, normalizeAngle, scaledSize, type Placement, type Project, type Result } from './layout';

export interface ComposePieceInfo {
  id: string;
  /** Size on the artboard (piece size × sharedScale). */
  width: number;
  height: number;
}

export interface ComposeRequest {
  goal: string;
  canvasWidth: number;
  canvasHeight: number;
  pieces: ComposePieceInfo[];
  placements: Placement[];
  lockedIds: string[];
  /** PNG data URL of the labelled inventory contact sheet. */
  contactSheet: string;
}

export type ProposalSource = 'live' | 'fixture';

export interface ComposeResponse {
  source: ProposalSource;
  model: string;
  placements: Placement[];
}

export const GOAL_MAX_LENGTH = 300;
export const CONTACT_SHEET_MAX_BYTES = 6_000_000;
const PLACEMENT_KEYS = ['pieceId', 'cx', 'cy', 'angleDeg', 'layer'] as const;

export function buildComposeRequest(project: Project, goal: string, contactSheet: string): ComposeRequest {
  return {
    goal: goal.trim().slice(0, GOAL_MAX_LENGTH),
    canvasWidth: project.canvasWidth,
    canvasHeight: project.canvasHeight,
    pieces: project.pieces.map((p) => {
      const { w, h } = scaledSize(project, p);
      return { id: p.id, width: w, height: h };
    }),
    placements: project.placements.map((p) => ({ ...p })),
    lockedIds: project.lockedIds.slice(),
    contactSheet,
  };
}

/** Structural checks on an untrusted request body (server side). */
export function validateComposeRequest(body: unknown): string[] {
  const e: string[] = [];
  const b = body as Partial<ComposeRequest> | null;
  if (!b || typeof b !== 'object') return ['Request body must be a JSON object.'];
  if (typeof b.goal !== 'string' || !b.goal.trim()) e.push('goal is required.');
  else if (b.goal.length > GOAL_MAX_LENGTH) e.push(`goal must be at most ${GOAL_MAX_LENGTH} characters.`);
  for (const k of ['canvasWidth', 'canvasHeight'] as const) {
    if (typeof b[k] !== 'number' || !Number.isFinite(b[k]) || b[k] <= 0) e.push(`${k} must be a positive number.`);
  }
  if (!Array.isArray(b.pieces) || b.pieces.length === 0) e.push('pieces must be a non-empty array.');
  if (!Array.isArray(b.placements)) e.push('placements must be an array.');
  if (!Array.isArray(b.lockedIds)) e.push('lockedIds must be an array.');
  if (typeof b.contactSheet !== 'string' || !b.contactSheet.startsWith('data:image/png;base64,')) {
    e.push('contactSheet must be a PNG data URL.');
  } else if (b.contactSheet.length > CONTACT_SHEET_MAX_BYTES) e.push('contactSheet is too large.');
  return e;
}

/** Project-equivalent built from a request so the server can reuse the same validator. */
export function projectFromRequest(req: ComposeRequest): Project {
  return {
    canvasWidth: req.canvasWidth,
    canvasHeight: req.canvasHeight,
    sharedScale: 1,
    pieces: req.pieces.map((p) => ({
      id: p.id, png: '', width: p.width, height: p.height,
      sourceBounds: { x: 0, y: 0, width: p.width, height: p.height },
    })),
    placements: req.placements,
    lockedIds: req.lockedIds,
  };
}

export const PROPOSAL_JSON_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['placements'],
  properties: {
    placements: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: [...PLACEMENT_KEYS],
        properties: {
          pieceId: { type: 'string' },
          cx: { type: 'number' },
          cy: { type: 'number' },
          angleDeg: { type: 'number' },
          layer: { type: 'integer' },
        },
      },
    },
  },
} as const;

export function buildPrompt(req: ComposeRequest): string {
  const locked = req.placements.filter((p) => req.lockedIds.includes(p.pieceId));
  return [
    'You arrange real, photographed paper scraps into a collage. The attached contact sheet shows every available piece with its ID.',
    `Goal: ${JSON.stringify(req.goal)}`,
    `Artboard: ${req.canvasWidth} x ${req.canvasHeight} px. Origin top-left, y grows downward.`,
    'Pieces (fixed size on the artboard, in px; you cannot resize them):',
    ...req.pieces.map((p) => `- ${p.id}: ${p.width} x ${p.height}`),
    `Current placements: ${JSON.stringify(req.placements)}`,
    locked.length
      ? `LOCKED placements. Copy these exactly, with identical cx, cy, angleDeg and layer: ${JSON.stringify(locked)}`
      : 'No pieces are locked.',
    'Rules:',
    '- Return JSON only: {"placements":[{"pieceId","cx","cy","angleDeg","layer"}]}.',
    '- cx, cy are the piece centre. angleDeg is clockwise and a multiple of 15 in [0, 360).',
    '- layer is a unique integer; higher draws on top.',
    '- Use only the listed IDs, each at most once. You may omit unlocked pieces; place at least one.',
    '- Every rotated piece must stay fully inside the artboard.',
    '- No scaling, flipping, recolouring or duplicating.',
  ].join('\n');
}

/** Extract a JSON value from model text (allows a fenced ```json block). */
export function extractJson(text: string): unknown {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const body = (fenced ? fenced[1] : text).trim();
  try {
    return JSON.parse(body);
  } catch {
    throw new Error('Model response is not valid JSON.');
  }
}

/**
 * Validate an untrusted proposal against the project. Returns the full next
 * project (pieces, scale and locks unchanged) or every error found.
 */
export function parseProposal(raw: unknown, project: Project): Result {
  let value = raw;
  if (typeof raw === 'string') {
    try {
      value = extractJson(raw);
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
  }
  if (!value || typeof value !== 'object' || !Array.isArray((value as { placements?: unknown }).placements)) {
    return { ok: false, error: 'Proposal must be an object with a "placements" array.' };
  }
  const extraTop = Object.keys(value).filter((k) => k !== 'placements');
  const items = (value as { placements: unknown[] }).placements;
  const errors: string[] = [];
  if (extraTop.length) errors.push(`Unsupported top-level fields: ${extraTop.join(', ')}.`);
  if (items.length === 0) errors.push('Proposal must place at least one piece.');
  const placements: Placement[] = [];
  items.forEach((it, i) => {
    if (!it || typeof it !== 'object') {
      errors.push(`placements[${i}] must be an object.`);
      return;
    }
    const o = it as Record<string, unknown>;
    const extra = Object.keys(o).filter((k) => !(PLACEMENT_KEYS as readonly string[]).includes(k));
    if (extra.length) errors.push(`placements[${i}]: unsupported transform fields ${extra.join(', ')}.`);
    if (typeof o.pieceId !== 'string') {
      errors.push(`placements[${i}]: pieceId must be a string.`);
      return;
    }
    if (!getPiece(project, o.pieceId)) {
      errors.push(`Unknown piece ID "${o.pieceId}".`);
      return;
    }
    const nums = ['cx', 'cy', 'angleDeg', 'layer'] as const;
    const bad = nums.filter((k) => typeof o[k] !== 'number' || !Number.isFinite(o[k] as number));
    if (bad.length) {
      errors.push(`${o.pieceId}: ${bad.join(', ')} must be finite numbers.`);
      return;
    }
    placements.push({
      pieceId: o.pieceId,
      cx: o.cx as number,
      cy: o.cy as number,
      angleDeg: normalizeAngle(o.angleDeg as number),
      layer: o.layer as number,
    });
  });
  if (errors.length) return { ok: false, error: errors.join(' ') };
  return commitChange(project, { ...project, placements });
}

// ---------------------------------------------------------------------------
// Browser client

export type ComposeErrorCode = 'NOT_CONFIGURED' | 'TIMEOUT' | 'CANCELLED' | 'UPSTREAM' | 'INVALID_PROPOSAL' | 'NETWORK';

export class ComposeError extends Error {
  readonly code: ComposeErrorCode;
  constructor(code: ComposeErrorCode, message: string) {
    super(message);
    this.name = 'ComposeError';
    this.code = code;
  }
}

export const CLIENT_TIMEOUT_MS = 90_000;

/** One request per call. No retries. Rejects with ComposeError. */
export async function requestComposition(
  req: ComposeRequest,
  opts: { signal?: AbortSignal; timeoutMs?: number; fetchImpl?: typeof fetch; endpoint?: string } = {},
): Promise<ComposeResponse> {
  const { signal, timeoutMs = CLIENT_TIMEOUT_MS, fetchImpl = fetch, endpoint = '/api/compose' } = opts;
  const ctl = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    ctl.abort();
  }, timeoutMs);
  const onAbort = () => ctl.abort();
  signal?.addEventListener('abort', onAbort);
  try {
    let res: Response;
    try {
      res = await fetchImpl(endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(req),
        signal: ctl.signal,
      });
    } catch {
      if (timedOut) throw new ComposeError('TIMEOUT', `No response within ${Math.round(timeoutMs / 1000)} s.`);
      if (signal?.aborted) throw new ComposeError('CANCELLED', 'Composition cancelled.');
      throw new ComposeError('NETWORK', 'Could not reach the composition server.');
    }
    let body: { error?: string; code?: string } & Partial<ComposeResponse>;
    try {
      body = await res.json();
    } catch {
      if (timedOut) throw new ComposeError('TIMEOUT', `No response within ${Math.round(timeoutMs / 1000)} s.`);
      if (signal?.aborted) throw new ComposeError('CANCELLED', 'Composition cancelled.');
      throw new ComposeError('UPSTREAM', `Server returned HTTP ${res.status} without JSON.`);
    }
    if (!res.ok) {
      const code = (['NOT_CONFIGURED', 'TIMEOUT', 'INVALID_PROPOSAL'] as const).find((c) => c === body.code) ?? 'UPSTREAM';
      throw new ComposeError(code, body.error ?? `Server returned HTTP ${res.status}.`);
    }
    if ((body.source !== 'live' && body.source !== 'fixture') || !Array.isArray(body.placements)) {
      throw new ComposeError('UPSTREAM', 'Malformed server response.');
    }
    return { source: body.source, model: String(body.model ?? ''), placements: body.placements };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}

/** Labelled grid of piece thumbnails (IDs and artboard sizes) for the model. */
export function buildContactSheet(project: Project, images: Map<string, CanvasImageSource>, cell = 200): string {
  const cols = Math.min(4, Math.max(1, project.pieces.length));
  const rows = Math.ceil(project.pieces.length / cols);
  const label = 28;
  const cv = document.createElement('canvas');
  cv.width = cols * cell;
  cv.height = rows * (cell + label);
  const ctx = cv.getContext('2d')!;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, cv.width, cv.height);
  ctx.font = '18px sans-serif';
  ctx.textBaseline = 'middle';
  project.pieces.forEach((p, i) => {
    const x0 = (i % cols) * cell;
    const y0 = Math.floor(i / cols) * (cell + label);
    const img = images.get(p.id);
    const k = Math.min((cell - 16) / p.width, (cell - 16) / p.height);
    if (img) ctx.drawImage(img, x0 + (cell - p.width * k) / 2, y0 + (cell - p.height * k) / 2, p.width * k, p.height * k);
    const { w, h } = scaledSize(project, p);
    ctx.fillStyle = '#000';
    ctx.fillText(`${p.id}  ${Math.round(w)}×${Math.round(h)}`, x0 + 8, y0 + cell + label / 2);
    ctx.strokeStyle = '#ddd';
    ctx.strokeRect(x0 + 0.5, y0 + 0.5, cell - 1, cell + label - 1);
  });
  return cv.toDataURL('image/png');
}
