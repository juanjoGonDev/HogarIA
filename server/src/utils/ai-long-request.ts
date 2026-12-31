import type { Context, MiddlewareHandler } from 'hono';
import type { AppEnv } from '../types/hono-env.js';

export const AI_REQUEST_ID_HEADER = 'x-ai-request-id';
const REQUEST_ID = /^[a-zA-Z0-9-]{16,64}$/;
const KEEP_MS = 10 * 60 * 1000;

type StoredResponse = { status: number; headers: Headers; body: ArrayBuffer };

/** Reverse proxies cut a silent request (90 s by default), so long AI answers are collected apart. */
export function createAiLongRequests(
  run: (request: Request, env: unknown) => Response | Promise<Response>,
  waitMs = 25_000
): { start: MiddlewareHandler<AppEnv>; collect: (c: Context<AppEnv>) => Promise<Response> } {
  // shortcut: answers live in this process, move them to SQLite if the API ever runs replicated.
  const works = new Map<string, Promise<StoredResponse>>();

  const settle = async (c: Context<AppEnv>, work: Promise<StoredResponse>): Promise<Response> => {
    let timer: NodeJS.Timeout | undefined;
    const pending = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), waitMs);
    });
    const stored = await Promise.race([work, pending]).finally(() => clearTimeout(timer));
    c.header('Cache-Control', 'no-store');
    return stored
      ? new Response(stored.body, { status: stored.status, headers: stored.headers })
      : c.json({ success: true, code: 'AI_REQUEST_PENDING' }, 202);
  };

  const execute = async (c: Context<AppEnv>): Promise<StoredResponse> => {
    const headers = new Headers(c.req.raw.headers);
    headers.delete(AI_REQUEST_ID_HEADER);
    const body = await c.req.raw.arrayBuffer();
    const response = await run(new Request(c.req.url, { method: 'POST', headers, body }), c.env);
    return {
      status: response.status,
      headers: new Headers(response.headers),
      body: await response.arrayBuffer()
    };
  };

  return {
    start: async (c, next) => {
      const id = c.req.header(AI_REQUEST_ID_HEADER);
      if (id === undefined || c.req.method !== 'POST') return next();
      if (!REQUEST_ID.test(id)) {
        return c.json({ success: false, code: 'INVALID_AI_REQUEST_ID' }, 400);
      }
      const key = `${c.get('userId')}:${id}`;
      let work = works.get(key);
      if (!work) {
        work = execute(c);
        works.set(key, work);
        const forget = () => setTimeout(() => works.delete(key), KEEP_MS).unref();
        work.then(forget, forget);
      }
      return settle(c, work);
    },
    collect: async (c) => {
      const work = works.get(`${c.get('userId')}:${c.req.param('id')}`);
      if (!work) return c.json({ success: false, code: 'AI_REQUEST_NOT_FOUND' }, 404);
      return settle(c, work);
    }
  };
}
