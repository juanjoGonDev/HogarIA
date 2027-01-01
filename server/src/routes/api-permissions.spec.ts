import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Hono } from 'hono';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';

process.env.DATABASE_PATH = ':memory:';
process.env.NODE_ENV = 'test';

type Sql = import('better-sqlite3').Database;
type Permissions = Record<string, Record<string, boolean> | boolean>;

let app: Hono<any>;
let db: Sql;
let closeDatabase: () => void;
let secret: string;

beforeAll(async () => {
  const database = await import('../config/database.js');
  closeDatabase = database.closeDatabase;
  await database.initializeDatabase();
  db = database.getDatabase();
  secret = (await import('../config/app.config.js')).config.auth.jwtSecret;
  app = (await import('../app.js')).createApp({ rateLimit: null });
});

beforeEach(() => {
  db.pragma('foreign_keys = OFF');
  for (const table of [
    'calendar_event_attendees',
    'calendar_events',
    'meals',
    'weekly_calendars',
    'recipes',
    'price_observations',
    'ingredients',
    'receipts',
    'ai_configs',
    'household_members',
    'households',
    'users'
  ]) {
    db.exec(`DELETE FROM ${table}`);
  }
  db.exec(`
    INSERT INTO users (id, name, email, password_hash, household_id) VALUES
      ('ana', 'Ana', 'ana@test.local', 'x', 'casa'), ('leo', 'Leo', 'leo@test.local', 'x', 'casa'),
      ('kid', 'Kid', 'kid@test.local', 'x', 'casa'), ('bea', 'Bea', 'bea@test.local', 'x', 'otra');
    INSERT INTO households (id, name, invite_code) VALUES
      ('casa', 'Casa', 'CASACODE'), ('otra', 'Otra', 'OTRACODE');
    INSERT INTO household_members (id, household_id, user_id, role, is_active) VALUES
      ('m-ana', 'casa', 'ana', 'admin', 1), ('m-leo', 'casa', 'leo', 'member', 1),
      ('m-kid', 'casa', 'kid', 'child', 1), ('m-bea', 'otra', 'bea', 'admin', 1);
  `);
  db.pragma('foreign_keys = ON');
});

afterAll(async () => {
  (await import('../utils/ticket-queue.js')).stopWorker();
  closeDatabase();
});

const tokenFor = (userId: string) =>
  jwt.sign({ sub: userId, email: `${userId}@test.local` }, secret, { expiresIn: '1h' });

async function call(
  userId: string,
  method: string,
  path: string,
  body?: unknown,
  token = tokenFor(userId)
) {
  const response = await app.request(`/api${path}`, {
    method,
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) })
  });
  return { status: response.status, body: (await response.json()) as any };
}

function permit(userId: string, permissions: Permissions) {
  db.prepare('UPDATE household_members SET permissions = ? WHERE user_id = ?').run(
    JSON.stringify(permissions),
    userId
  );
}

function moveHome(userId: string) {
  db.prepare('UPDATE household_members SET is_active = 0 WHERE user_id = ?').run(userId);
  db.prepare(
    `INSERT INTO household_members (id, household_id, user_id, role, is_active)
     VALUES (?, 'otra', ?, 'member', 1)`
  ).run(`moved-${userId}`, userId);
  db.prepare("UPDATE users SET household_id = 'otra' WHERE id = ?").run(userId);
}

describe('pantry permissions', () => {
  beforeEach(() => {
    db.exec(`INSERT INTO ingredients (id, user_id, household_id, name, category, quantity, unit)
             VALUES ('milk', 'ana', 'casa', 'Milk', 'Lácteos', 0, 'l')`);
  });

  it('lets a child look but not change anything', async () => {
    expect((await call('kid', 'GET', '/pantry/ingredients')).status).toBe(200);
    expect((await call('kid', 'DELETE', '/pantry/ingredients/milk')).status).toBe(403);
    expect((await call('kid', 'POST', '/pantry/categories', { name: 'Mine' })).status).toBe(403);
    expect((await call('kid', 'POST', '/shopping/lists/any/complete', {})).status).toBe(403);
    expect((await call('kid', 'POST', '/receipts/any/confirm', {})).status).toBe(403);
    expect((await call('kid', 'POST', '/pending-actions/resolve', {})).status).toBe(403);
    expect((await call('kid', 'PUT', '/products/link', {})).status).toBe(403);
    expect(db.prepare("SELECT 1 FROM ingredients WHERE id = 'milk'").get()).toBeTruthy();
  });

  it('hides stock, receipts and suggestions from someone without view', async () => {
    permit('leo', { pantry: { view: false, edit: false } });
    for (const path of ['/pantry/ingredients', '/shopping/suggested', '/receipts', '/products']) {
      expect((await call('leo', 'GET', path)).status, path).toBe(403);
    }
    expect((await call('leo', 'GET', '/shopping/lists')).status).toBe(200);
    expect((await call('leo', 'GET', '/pending-actions')).status).toBe(200);
    permit('leo', { pantry: { view: false, edit: false }, calendar: { view: true, edit: false } });
    expect((await call('leo', 'GET', '/pending-actions')).status).toBe(403);
  });

  it('keeps what a member and an administrator could already do', async () => {
    expect((await call('leo', 'POST', '/pantry/categories', { name: 'Extra' })).status).toBe(201);
    expect((await call('ana', 'DELETE', '/pantry/ingredients/milk')).status).toBe(200);
  });
});

describe('people who left the household', () => {
  it('cannot delete its prices nor see what it plans to buy', async () => {
    db.exec(`
      INSERT INTO price_observations
        (id, user_id, household_id, product_key, product_name, price_minor, quantity, source, observed_at)
        VALUES ('old', 'leo', 'casa', 'milk', 'Milk', 100, 1, 'manual', '2026-01-01');
      INSERT INTO recipes (id, name, difficulty, servings, author, author_id, ingredients)
        VALUES ('soup', 'Soup', 'easy', 2, 'user', 'leo', '[{"name":"Secret leek","quantity":2,"unit":"ud"}]');
      INSERT INTO weekly_calendars (id, user_id, household_id, week_start, week_end)
        VALUES ('week', 'leo', 'casa', '2026-01-01', '2026-01-07');
      INSERT INTO meals (id, calendar_id, date, meal_type, recipe_id, servings)
        VALUES ('meal', 'week', date('now', '+1 day'), 'lunch', 'soup', 2);
    `);
    const before = await call('leo', 'GET', '/shopping/suggested');
    expect(JSON.stringify(before.body)).toContain('Secret leek');
    moveHome('leo');
    expect((await call('leo', 'DELETE', '/shopping/prices/old')).status).toBe(404);
    const suggested = await call('leo', 'GET', '/shopping/suggested');
    expect(suggested.status).toBe(200);
    expect(JSON.stringify(suggested.body)).not.toContain('Secret leek');
  });

  it('stops the live shopping stream', async () => {
    const response = await app.request('/api/shopping/stream/tray', {
      headers: { authorization: `Bearer ${tokenFor('leo')}` }
    });
    const reader = response.body!.getReader();
    await reader.read();
    moveHome('leo');
    await call('ana', 'POST', '/shopping/lists', { name: 'Private plans' });
    let rest = '';
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      rest += new TextDecoder().decode(value);
    }
    expect(rest).not.toContain('event: change');
  });

  it('can no longer change or read its events', async () => {
    db.exec(`
      INSERT INTO calendar_events (id, household_id, user_id, title, kind, date) VALUES
        ('mine', 'casa', 'leo', 'Dinner', 'other', '2026-12-31'),
        ('invited', 'casa', 'ana', 'Surprise', 'other', '2026-12-31');
      INSERT INTO calendar_event_attendees (event_id, user_id, added_by) VALUES ('invited', 'leo', 'ana');
    `);
    moveHome('leo');
    expect((await call('leo', 'PATCH', '/calendar/events/mine', { title: 'x' })).status).toBe(403);
    expect((await call('leo', 'DELETE', '/calendar/events/mine')).status).toBe(403);
    const seen = await call('leo', 'GET', '/calendar/events?from=2026-12-01&to=2026-12-31');
    expect(JSON.stringify(seen.body)).not.toContain('Surprise');
    const invite = await call('ana', 'POST', '/calendar/events', {
      title: 'x',
      kind: 'other',
      date: '2026-12-31',
      attendeeIds: ['leo']
    });
    expect(invite.body.code).toBe('ATTENDEE_NOT_IN_HOUSEHOLD');
  });
});

describe('calendar permissions', () => {
  const event = { title: 'Plan', kind: 'other', date: '2026-12-31' };

  it('hides shared events without calendar.view and keeps own ones', async () => {
    db.exec(`INSERT INTO calendar_events (id, household_id, user_id, title, kind, date) VALUES
      ('shared', 'casa', 'ana', 'Doctor', 'other', '2026-12-31'),
      ('own', NULL, 'leo', 'Gym', 'other', '2026-12-31')`);
    const titles = async () =>
      (await call('leo', 'GET', '/calendar/events?from=2026-12-01&to=2026-12-31')).body.data.map(
        (e: any) => e.title
      );
    expect(await titles()).toEqual(expect.arrayContaining(['Doctor', 'Gym']));
    permit('leo', { calendar: { view: false, edit: false } });
    expect(await titles()).toEqual(['Gym']);
  });

  it('lets a child write private events but not shared ones', async () => {
    const own = await call('kid', 'POST', '/calendar/events', event);
    expect(own.status).toBe(201);
    const share = { ...event, sharedWithHousehold: true };
    expect((await call('kid', 'POST', '/calendar/events', share)).status).toBe(403);
    expect(
      (
        await call('kid', 'PATCH', `/calendar/events/${own.body.data.id}`, {
          sharedWithHousehold: true
        })
      ).status
    ).toBe(403);
    expect((await call('leo', 'POST', '/calendar/events', share)).status).toBe(201);
  });

  it('protects confirmed household meals after losing calendar.edit', async () => {
    db.pragma('foreign_keys = OFF');
    db.exec(`
      INSERT INTO weekly_calendars (id, user_id, household_id, week_start, week_end)
        VALUES ('week', 'leo', 'casa', '2026-12-28', '2027-01-03');
      INSERT INTO meals (id, calendar_id, date, meal_type, custom_meal, source_proposal_id) VALUES
        ('confirmed', 'week', '2026-12-31', 'lunch', 'Rice', 'proposal'),
        ('private', 'week', '2026-12-31', 'dinner', 'Soup', NULL);
    `);
    permit('leo', { calendar: { view: true, edit: false } });
    const change = { customMeal: 'Other' };
    expect((await call('leo', 'PATCH', '/calendar/meals/confirmed', change)).status).toBe(403);
    expect((await call('leo', 'DELETE', '/calendar/meals/confirmed')).status).toBe(403);
    expect(
      (
        await call('leo', 'PATCH', '/calendar/meals/bulk/replace-selected', {
          replacements: [{ id: 'confirmed', customMeal: 'Other' }]
        })
      ).status
    ).toBe(403);
    expect((await call('leo', 'DELETE', '/calendar/meals/private')).status).toBe(200);
    db.exec('DELETE FROM meals');
    db.pragma('foreign_keys = ON');
  });

  it("does not plan somebody else's private recipe", async () => {
    db.exec(`INSERT INTO recipes (id, name, difficulty, servings, author, author_id, is_public)
             VALUES ('secret', 'Secret', 'easy', 2, 'user', 'bea', 0)`);
    const planned = await call('leo', 'POST', '/calendar/meals', {
      date: '2026-12-31',
      mealType: 'lunch',
      recipeId: 'secret'
    });
    expect(planned.body.code).toBe('RECIPE_NOT_FOUND');
  });
});

describe('recipe permissions', () => {
  it('applies view, create and AI generation', async () => {
    expect((await call('kid', 'GET', '/recipes')).status).toBe(200);
    expect((await call('kid', 'POST', '/recipes', {})).status).toBe(403);
    expect((await call('kid', 'POST', '/ai/generate-recipe', {})).status).toBe(403);
    expect((await call('kid', 'POST', '/ai/plan-week/preview', {})).status).toBe(403);
    expect((await call('leo', 'POST', '/recipes', {})).status).toBe(400);
    permit('leo', { recipes: { view: false } });
    expect((await call('leo', 'GET', '/recipes')).status).toBe(403);
  });
});

describe('own recipes', () => {
  const stored = (userId: string) =>
    JSON.parse(
      (
        db.prepare('SELECT permissions FROM household_members WHERE user_id = ?').get(userId) as {
          permissions: string;
        }
      ).permissions
    );

  beforeEach(() => {
    db.exec(`INSERT INTO recipes (id, name, difficulty, servings, author, author_id)
             VALUES ('stew', 'Stew', 'easy', 2, 'user', 'leo')`);
  });

  it('can be edited and deleted by a member unless the household says otherwise', async () => {
    expect((await call('leo', 'PATCH', '/recipes/stew', { name: 'Rice' })).status).toBe(200);
    permit('leo', { recipes: { edit: false, delete: false } });
    expect((await call('leo', 'PATCH', '/recipes/stew', { name: 'Soup' })).body.code).toBe(
      'PERMISSION_DENIED'
    );
    expect((await call('leo', 'DELETE', '/recipes/stew')).body.code).toBe('PERMISSION_DENIED');
    expect((await call('leo', 'PATCH', '/recipes/stew', { isFavorite: true })).status).toBe(200);
    permit('leo', { recipes: { edit: false, delete: true } });
    expect((await call('leo', 'DELETE', '/recipes/stew')).status).toBe(200);
  });

  it('cannot be edited through the assistant either', async () => {
    permit('leo', { recipes: { edit: false } });
    const before = {
      name: 'Stew',
      servings: 2,
      ingredients: [{ name: 'Leek', quantity: 1, unit: 'g' }],
      steps: [{ stepNumber: 1, instruction: 'Boil' }]
    };
    const response = await app.request('/api/recipes/stew/assistant-update', {
      method: 'PATCH',
      headers: {
        authorization: `Bearer ${tokenFor('leo')}`,
        'content-type': 'application/json',
        'x-assistant-household-id': 'casa',
        'x-assistant-action-id': '0f8fad5b-d9cb-469f-a165-70867728950e'
      },
      body: JSON.stringify({
        assistantAction: { operation: 'update_recipe_content', targetId: 'stew', before },
        changes: { servings: 4, ingredients: [], instructions: [] }
      })
    });
    expect(response.status).toBe(403);
  });

  it('keeps working for current members after the update, and only then', async () => {
    const { enableOwnRecipePermissions } = await import('../utils/household-permissions.js');
    const old = {
      pantry: { view: true, edit: false, manage: false },
      recipes: { view: true, create: true, edit: false, delete: false, generateAI: true },
      members: { invite: false, kick: true, manageRoles: false }
    };
    permit('leo', old);
    permit('kid', old);
    enableOwnRecipePermissions(db);
    expect(stored('leo')).toEqual({
      pantry: { view: true, edit: false },
      recipes: { view: true, create: true, edit: true, delete: true, generateAI: true },
      members: { invite: false, kick: true }
    });
    expect(stored('kid').recipes).toMatchObject({ edit: false, delete: false });

    const change = { memberId: 'm-leo', memberPermissions: old };
    expect((await call('ana', 'PATCH', '/household', change)).status).toBe(200);
    enableOwnRecipePermissions(db);
    expect(stored('leo').recipes).toMatchObject({ edit: false, delete: false });
    expect(stored('leo').pantry).not.toHaveProperty('manage');
  });

  it('ignores permissions that cannot be read', async () => {
    const { enableOwnRecipePermissions } = await import('../utils/household-permissions.js');
    db.exec("UPDATE household_members SET permissions = 'broken' WHERE user_id = 'leo'");
    expect(() => enableOwnRecipePermissions(db)).not.toThrow();
  });
});

describe('household administration', () => {
  it('keeps the invite code for those who may invite', async () => {
    expect((await call('leo', 'POST', '/household/regenerate-invite', {})).status).toBe(403);
    expect((await call('leo', 'GET', '/household')).body.data).not.toHaveProperty('inviteCode');
    expect((await call('ana', 'GET', '/household')).body.data.inviteCode).toBe('CASACODE');
    permit('leo', { members: { invite: true } });
    expect((await call('leo', 'POST', '/household/regenerate-invite', {})).status).toBe(200);
  });

  it('cannot wipe permissions through a status change', async () => {
    permit('ana', { settings: true });
    permit('leo', { members: { kick: true } });
    const attempt = await call('leo', 'PATCH', '/household', {
      memberId: 'm-ana',
      memberActive: true,
      memberPermissions: null
    });
    expect(attempt.status).toBe(400);
    expect(
      db.prepare("SELECT permissions FROM household_members WHERE id = 'm-ana'").get()
    ).toEqual({ permissions: '{"settings":true}' });
  });

  it('changes the invite code when someone is deactivated', async () => {
    const result = await call('ana', 'PATCH', '/household', {
      memberId: 'm-leo',
      memberActive: false
    });
    expect(result.status).toBe(200);
    expect(result.body.data.inviteCode).not.toBe('CASACODE');
  });

  it('does not send the stored AI key to another server', async () => {
    permit('leo', { settings: true });
    db.exec(`INSERT INTO ai_configs (id, user_id, household_id, name, provider, base_url, api_key, model)
             VALUES ('ai', 'ana', 'casa', 'AI', 'custom', 'https://ai.example/v1', 'test-key', 'm')`);
    const move = { baseUrl: 'https://elsewhere.example/v1' };
    const denied = await call('leo', 'PATCH', '/ai/configs/ai', move);
    expect(denied.body.code).toBe('AI_API_KEY_REQUIRED');
    expect(
      (await call('leo', 'PATCH', '/ai/configs/ai', { baseUrl: 'https://ai.example/v2' })).status
    ).toBe(200);
    expect(
      (await call('leo', 'PATCH', '/ai/configs/ai', { ...move, apiKey: 'their-own' })).status
    ).toBe(200);
  });
});

describe('sessions and files', () => {
  it('ends other sessions when the password changes', async () => {
    db.prepare("UPDATE users SET password_hash = ? WHERE id = 'leo'").run(
      bcrypt.hashSync('old-password', 4)
    );
    const { body } = await call('leo', 'POST', '/auth/login', {
      email: 'leo@test.local',
      password: 'old-password'
    });
    const stolen = body.data;
    const changed = await call('leo', 'POST', '/auth/change-password', {
      oldPassword: 'old-password',
      newPassword: 'New-password1'
    });
    expect(changed.status).toBe(200);
    expect((await call('leo', 'GET', '/auth/profile', undefined, stolen.token)).status).toBe(401);
    expect(
      (await call('leo', 'POST', '/auth/refresh', { refreshToken: stolen.refreshToken })).status
    ).toBe(401);
    const { token, refreshToken } = changed.body.data;
    expect((await call('leo', 'GET', '/auth/profile', undefined, token)).status).toBe(200);
    expect((await call('leo', 'POST', '/auth/refresh', { refreshToken })).status).toBe(200);
  });

  it("does not let anyone claim, and so delete, somebody else's photo", async () => {
    const avatar = '/api/uploads/avatars/ana-0123456789.png';
    db.prepare("UPDATE users SET avatar = ? WHERE id = 'ana'").run(avatar);
    expect((await call('leo', 'PATCH', '/auth/profile', { avatar })).status).toBe(400);
    expect((await call('ana', 'PATCH', '/auth/profile', { avatar })).status).toBe(200);
  });

  it('serves a receipt only through its signed link and deletes the file with it', async () => {
    const { existsSync } = await import('node:fs');
    const { isSignedUpload, resolveUploadUrl, signedUploadUrl, storeTicket } =
      await import('../utils/uploads.js');
    const path = storeTicket('ana', Buffer.from([0x89, 0x50, 0x4e, 0x47]), 'png');
    db.prepare(
      `INSERT INTO receipts (id, user_id, household_id, status, file_url, file_kind)
       VALUES ('r1', 'ana', 'casa', 'review', ?, 'png')`
    ).run(path);
    const { fileUrl, files } = (await call('ana', 'GET', '/receipts/r1')).body.data;
    expect(files[0].url).toBe(fileUrl);
    expect((await app.request(fileUrl)).status).toBe(200);
    expect((await app.request(path)).status).toBe(404);
    expect((await app.request(`${fileUrl}0`)).status).toBe(404);

    const link = new URL(signedUploadUrl(path), 'http://local').searchParams;
    const tomorrow = Date.now() + 24 * 3600 * 1000;
    expect(isSignedUpload(path, link.get('expires')!, link.get('signature')!, tomorrow)).toBe(
      false
    );

    expect((await call('ana', 'DELETE', '/receipts/r1')).status).toBe(200);
    expect(existsSync(resolveUploadUrl(path)!)).toBe(false);
  });

  it('bounds what an anonymous visitor can write to the logs', async () => {
    const post = (body: unknown) =>
      app.request('/api/logs', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body)
      });
    expect((await post({ message: 'x'.repeat(70_000) })).status).toBe(413);
    expect((await post({ message: 'fine', level: 'whatever' })).status).toBe(200);
    const { isRateLimitExempt } = await import('../app.js');
    expect(isRateLimitExempt('/api/logs')).toBe(true);
    expect(isRateLimitExempt('/api/logs', 'POST')).toBe(false);
  });

  it('refuses a published signing key in production', async () => {
    const { signingKey } = await import('../config/app.config.js');
    expect(() => signingKey({ NODE_ENV: 'production' })).toThrow(/JWT_SECRET/);
    expect(signingKey({ NODE_ENV: 'production', JWT_SECRET: 'private-value' })).toBe(
      'private-value'
    );
  });

  it('counts sign-in attempts by the address the proxy saw', async () => {
    const limited = (await import('../app.js')).createApp({
      rateLimit: { windowMs: 60_000, limit: 1000 }
    });
    const attempt = (index: number) =>
      limited.request('/api/auth/login', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-forwarded-for': `10.0.0.${index}`,
          'x-real-ip': '203.0.113.9'
        },
        body: JSON.stringify({ email: 'nobody@test.local', password: 'wrong-password' })
      });
    const statuses: number[] = [];
    for (let index = 0; index < 21; index += 1) statuses.push((await attempt(index)).status);
    expect(statuses[0]).toBe(401);
    expect(statuses.at(-1)).toBe(429);
  });
});
