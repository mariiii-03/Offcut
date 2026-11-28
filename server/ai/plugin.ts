/**
 * Vite plugin that mounts POST /api/compose on the dev and preview servers.
 * The env object comes from loadEnv() in vite.config.ts and stays server-side.
 */
import type { Plugin } from 'vite';
import { AdapterError, compose, loadAiConfig } from './adapter';

const MAX_BODY_BYTES = 8_000_000;

interface Req extends AsyncIterable<Uint8Array> {
  method?: string;
  url?: string;
}
interface Res {
  statusCode: number;
  setHeader(name: string, value: string): void;
  end(body: string): void;
}
type Middlewares = { use(path: string, fn: (req: Req, res: Res, next: () => void) => void): void };

function send(res: Res, status: number, body: unknown) {
  res.statusCode = status;
  res.setHeader('content-type', 'application/json');
  res.setHeader('cache-control', 'no-store');
  res.end(JSON.stringify(body));
}

async function readJson(req: Req): Promise<unknown> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > MAX_BODY_BYTES) throw new AdapterError(413, 'BAD_REQUEST', 'Request body is too large.');
    chunks.push(c);
  }
  const buf = new Uint8Array(size);
  let o = 0;
  for (const c of chunks) {
    buf.set(c, o);
    o += c.length;
  }
  try {
    return JSON.parse(new TextDecoder().decode(buf));
  } catch {
    throw new AdapterError(400, 'BAD_REQUEST', 'Request body is not valid JSON.');
  }
}

export function composeHandler(env: Record<string, string | undefined>, fetchImpl: typeof fetch = fetch) {
  return async (req: Req, res: Res, next: () => void) => {
    const cfg = loadAiConfig(env);
    if (req.method === 'GET') {
      // Status only. Never includes the key or model credentials.
      return send(res, 200, 'error' in cfg
        ? { configured: false, error: cfg.error }
        : { configured: true, source: cfg.provider === 'fixture' ? 'fixture' : 'live' });
    }
    if (req.method !== 'POST') return next();
    if ('error' in cfg) return send(res, 503, { code: 'NOT_CONFIGURED', error: cfg.error });
    try {
      const body = await readJson(req);
      send(res, 200, await compose(body, cfg, fetchImpl));
    } catch (e) {
      if (e instanceof AdapterError) send(res, e.status, { code: e.code, error: e.message });
      else send(res, 500, { code: 'UPSTREAM', error: 'Unexpected server error.' });
    }
  };
}

export function offcutAiPlugin(env: Record<string, string | undefined>): Plugin {
  const mount = (m: Middlewares) => m.use('/api/compose', composeHandler(env));
  return {
    name: 'offcut-ai',
    configureServer(server) {
      mount(server.middlewares as unknown as Middlewares);
    },
    configurePreviewServer(server) {
      mount(server.middlewares as unknown as Middlewares);
    },
  };
}
