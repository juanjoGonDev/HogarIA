import { Hono } from 'hono';
import { beforeEach, describe, expect, it } from 'vitest';
import type { AppEnv } from '../types/hono-env.js';
import { AI_REQUEST_ID_HEADER, createAiLongRequests } from './ai-long-request.js';

const ID = 'a1b2c3d4e5f60718';

describe('long AI requests', () => {
  let app: Hono<AppEnv>;
  let runs: number;
  let finish: (response: Response) => void;

  beforeEach(() => {
    runs = 0;
    app = new Hono<AppEnv>();
    const long = createAiLongRequests((request) => app.fetch(request), 20);
    app.use('*', async (c, next) => {
      c.set('userId', c.req.header('x-user') ?? 'ana');
      await next();
    });
    app.use('*', long.start);
    app.get('/requests/:id', long.collect);
    app.post('/slow', async (c) => {
      runs += 1;
      const received = await c.req.json();
      const answer = await new Promise<Response>((resolve) => (finish = resolve));
      return c.json({ received, answer: await answer.json() }, answer.status as 200);
    });
    app.post('/broken', () => {
      throw new Error('boom');
    });
  });

  const post = (id: string, user = 'ana', path = '/slow') =>
    app.request(path, {
      method: 'POST',
      headers: { [AI_REQUEST_ID_HEADER]: id, 'x-user': user, 'content-type': 'application/json' },
      body: JSON.stringify({ week: 1 })
    });

  it('hands over the original status and body once the answer is ready', async () => {
    const first = await post(ID);
    expect(first.status).toBe(202);
    expect(await first.json()).toMatchObject({ code: 'AI_REQUEST_PENDING' });

    finish(Response.json({ code: 'AI_TIMEOUT' }, { status: 504 }));
    const collected = await app.request(`/requests/${ID}`);
    expect(collected.status).toBe(504);
    expect(await collected.json()).toEqual({
      received: { week: 1 },
      answer: { code: 'AI_TIMEOUT' }
    });
  });

  it('joins a repeated request to the work already running', async () => {
    await Promise.all([post(ID), post(ID)]);
    expect(runs).toBe(1);
    finish(Response.json({ ok: true }));
    expect((await post(ID)).status).toBe(200);
    expect(runs).toBe(1);
  });

  it('never shows the answer to another user', async () => {
    await post(ID);
    expect((await app.request(`/requests/${ID}`, { headers: { 'x-user': 'luis' } })).status).toBe(
      404
    );
    expect((await app.request(`/requests/${ID}`)).status).toBe(202);
  });

  it('rejects malformed identifiers and leaves plain requests alone', async () => {
    expect((await post('no')).status).toBe(400);
    const plain = app.request('/slow', { method: 'POST', body: '{}' });
    await new Promise((resolve) => setTimeout(resolve, 40));
    finish(Response.json({ ok: true }));
    expect((await plain).status).toBe(200);
  });

  it('delivers an unexpected failure instead of leaving the request pending', async () => {
    expect((await post(ID, 'ana', '/broken')).status).toBe(500);
  });
});
