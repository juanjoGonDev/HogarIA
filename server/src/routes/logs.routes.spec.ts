import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import jwt from 'jsonwebtoken';

process.env.DATABASE_PATH = ':memory:';
process.env.NODE_ENV = 'test';

describe('server log access', () => {
  let app: Awaited<ReturnType<typeof import('../app.js').createApp>>;
  let store: typeof import('../utils/log-store.js');
  let closeDatabase: () => void;
  let token: string;

  beforeAll(async () => {
    const database = await import('../config/database.js');
    const { config } = await import('../config/app.config.js');
    const { createApp } = await import('../app.js');
    store = await import('../utils/log-store.js');
    await database.initializeDatabase();
    closeDatabase = database.closeDatabase;
    const db = database.getDatabase();
    db.prepare(
      "INSERT INTO users (id, name, email, password_hash) VALUES ('ana', 'Ana', 'ana@logs.test', 'x')"
    ).run();
    db.prepare(
      "INSERT INTO households (id, name, invite_code) VALUES ('casa', 'Casa', 'QA')"
    ).run();
    db.prepare(
      "INSERT INTO household_members (id, household_id, user_id, role, is_active) VALUES ('m', 'casa', 'ana', 'admin', 1)"
    ).run();
    db.prepare("UPDATE users SET household_id = 'casa' WHERE id = 'ana'").run();
    token = jwt.sign({ sub: 'ana', email: 'ana@logs.test' }, config.auth.jwtSecret, {
      expiresIn: '1h'
    });
    app = createApp({ rateLimit: null });
  });

  afterAll(() => closeDatabase());
  beforeEach(() => store.clearLogs());

  it('keeps reading, streaming and clearing behind a session', async () => {
    store.addLog({ timestamp: '2026-12-30', level: 'info', source: 'server', message: 'privado' });
    expect((await app.request('/api/logs')).status).toBe(401);
    expect((await app.request('/api/logs/stream')).status).toBe(401);
    expect((await app.request('/api/logs/stream?access_token=falso')).status).toBe(401);
    expect((await app.request(`/api/logs?access_token=${token}`)).status).toBe(401);
    expect((await app.request('/api/logs', { method: 'DELETE' })).status).toBe(401);
    expect(store.getLogs().some((entry) => entry.message === 'privado')).toBe(true);

    const headers = { authorization: `Bearer ${token}` };
    const read = await app.request('/api/logs', { headers });
    expect(read.status).toBe(200);
    expect(((await read.json()) as { data: { logs: unknown[] } }).data.logs).toContainEqual(
      expect.objectContaining({ message: 'privado' })
    );
    expect((await app.request('/api/logs', { method: 'DELETE', headers })).status).toBe(200);
    expect(store.getLogs().some((entry) => entry.message === 'privado')).toBe(false);
  });

  it('streams as text/event-stream, the only type EventSource accepts', async () => {
    const response = await app.request(`/api/logs/stream?access_token=${token}`);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('text/event-stream');
    const reader = response.body!.getReader();
    const decoder = new TextDecoder();
    let text = '';
    for (let i = 0; i < 6 && !text.includes('"type":"connected"'); i++) {
      const chunk = await reader.read();
      if (chunk.done) break;
      text += decoder.decode(chunk.value, { stream: true });
    }
    await reader.cancel().catch(() => undefined);
    expect(text).toContain('data: {"type":"connected"');
  });

  it('accepts browser errors without a session and masks invite codes and tokens', async () => {
    const response = await app.request('/api/logs', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        message: 'GET http://casa.test/api/household/invite/ABCD1234 404 (join/x)',
        stack: 'at /api/household/join/ABCD1234?x=1',
        url: 'http://casa.test/invite/ABCD1234'
      })
    });
    expect(response.status).toBe(200);
    store.addLog({
      timestamp: '2026-12-30',
      level: 'info',
      source: 'server',
      message: '<-- GET /api/logs/stream?access_token=secreto&x=1'
    });
    const stored = JSON.stringify(store.getLogs());
    expect(stored).not.toContain('ABCD1234');
    expect(stored).not.toContain('secreto');
    expect(stored).toContain('/api/household/invite/···');
    expect(stored).toContain('&x=1');
  });
});
