import { afterAll, beforeAll, describe, expect, it } from 'vitest';

process.env.DATABASE_PATH = ':memory:';
process.env.NODE_ENV = 'test';

type Sql = import('better-sqlite3').Database;
let db: Sql;
let closeDatabase: () => void;

function insertUser(id: string, householdId: string, taste: Record<string, unknown>): void {
  db.prepare(
    'INSERT INTO users (id, email, name, password_hash, household_id, preferences) VALUES (?, ?, ?, ?, ?, ?)'
  ).run(
    id,
    `${id}@participants.test`,
    `Nombre ${id}`,
    'hash',
    householdId,
    JSON.stringify({ taste })
  );
  db.prepare(
    `INSERT INTO household_members (id, household_id, user_id, role, permissions)
     VALUES (?, ?, ?, 'admin', '{}')`
  ).run(`${id}-member`, householdId, id);
}

beforeAll(async () => {
  const database = await import('../config/database.js');
  await database.initializeDatabase();
  db = database.getDatabase();
  closeDatabase = database.closeDatabase;
  db.prepare('INSERT INTO households (id, name, invite_code) VALUES (?, ?, ?)').run(
    'diet-home',
    'Hogar dietas',
    'invite-diet-home'
  );
  insertUser('diet-veg', 'diet-home', { allergies: ['huevo'], diets: ['vegetariana'] });
  insertUser('diet-omni', 'diet-home', { likes: ['verduras'], diets: 'vegana' });
});

afterAll(() => closeDatabase());

describe('resolveAiParticipantContext · dietas de los miembros', () => {
  it('incluye en el prompt las dietas de los miembros seleccionados', async () => {
    const { resolveAiParticipantContext } = await import('./ai-participants.js');

    const context = resolveAiParticipantContext(db, 'diet-veg', undefined, []);

    expect(context.valid).toBe(true);
    expect(context.prompt).toContain('Dietas de los participantes: vegetariana');
    expect(context.prompt).not.toContain('Nombre diet-veg');
  });

  it('no inventa dietas si ningún miembro elegido tiene una', async () => {
    const { resolveAiParticipantContext } = await import('./ai-participants.js');

    const context = resolveAiParticipantContext(db, 'diet-veg', ['diet-omni-member'], []);

    expect(context.prompt).not.toContain('Dietas de los participantes');
  });

  it('mantiene separadas las dietas de miembros y de invitados', async () => {
    const { resolveAiParticipantContext } = await import('./ai-participants.js');

    const context = resolveAiParticipantContext(
      db,
      'diet-veg',
      ['diet-veg-member'],
      [
        {
          allergies: [],
          intolerances: [],
          diets: ['vegetariana', 'sin gluten'],
          likes: [],
          dislikes: [],
          notes: ''
        }
      ]
    );

    expect(context.prompt).toContain('Dietas de los participantes: vegetariana');
    expect(context.prompt).toContain('Dietas de invitados: vegetariana, sin gluten');
  });
});
