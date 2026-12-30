import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import Database from 'better-sqlite3';

/**
 * La BD cambio de nombre con la marca (recipeapp.db -> hogaria.sqlite) y la
 * adopcion del fichero heredado es lo unico que separa un despliegue que
 * sobrevive al de uno que empieza de cero. Son pruebas de sistema de ficheros
 * sobre un tmpdir, no de negocio: lo que se exige es que nunca se pierda ni se
 * pise un byte.
 */

type DbModule = typeof import('./database.js');

let dir: string;
let saved: NodeJS.ProcessEnv;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'hogaria-db-'));
  saved = { ...process.env };
});

afterEach(() => {
  vi.resetModules();
  process.env = { ...saved };
  rmSync(dir, { recursive: true, force: true });
});

/** El modulo de config lee DATABASE_PATH al importarse: hay que aislarlo. */
async function dbModuleWith(databasePath: string): Promise<DbModule> {
  vi.resetModules();
  process.env.DATABASE_PATH = databasePath;
  process.env.NODE_ENV = 'test';
  return import('./database.js');
}

const target = () => join(dir, 'hogaria.sqlite');

describe('adoptLegacyDatabase', () => {
  it('no hace nada donde no hay nada que adoptar', async () => {
    const { adoptLegacyDatabase } = await dbModuleWith(':memory:');

    expect(adoptLegacyDatabase(target())).toBeNull();
    expect(existsSync(target())).toBe(false);
  });

  it('adopta la recipeapp.db y se lleva el WAL y el SHM consigo', async () => {
    const legacy = join(dir, 'recipeapp.db');
    const handle = new Database(legacy);
    handle.pragma('journal_mode = WAL');
    handle.exec("CREATE TABLE t (v TEXT); INSERT INTO t VALUES ('sigue aqui')");
    handle.close();
    writeFileSync(`${legacy}-wal`, 'wal-sucio');
    writeFileSync(`${legacy}-shm`, 'shm-sucio');

    const { adoptLegacyDatabase } = await dbModuleWith(':memory:');

    expect(adoptLegacyDatabase(target())).toBe(legacy);
    expect(existsSync(legacy)).toBe(false);
    expect(existsSync(`${legacy}-wal`)).toBe(false);
    expect(existsSync(`${legacy}-shm`)).toBe(false);
    expect(readFileSync(`${target()}-wal`, 'utf8')).toBe('wal-sucio');
    expect(readFileSync(`${target()}-shm`, 'utf8')).toBe('shm-sucio');

    const opened = new Database(target());
    expect(opened.prepare('SELECT v FROM t').get()).toEqual({ v: 'sigue aqui' });
    opened.close();
  });

  it('prefiere la recipeapp.db cuando las dos heredadas estan ahi', async () => {
    writeFileSync(join(dir, 'recipeapp.db'), 'esta-gano');
    writeFileSync(join(dir, 'mi-cocinai.db'), 'esta-perdio');

    const { adoptLegacyDatabase } = await dbModuleWith(':memory:');

    expect(adoptLegacyDatabase(target())).toBe(join(dir, 'recipeapp.db'));
    expect(readFileSync(target(), 'utf8')).toBe('esta-gano');
    // La otra no se toca: no es nuestra, y borrar datos ajenos no es parte de un renombre.
    expect(readFileSync(join(dir, 'mi-cocinai.db'), 'utf8')).toBe('esta-perdio');
  });

  it('nunca pisa una base de datos que ya existe', async () => {
    writeFileSync(target(), 'nueva');
    writeFileSync(join(dir, 'recipeapp.db'), 'vieja');

    const { adoptLegacyDatabase } = await dbModuleWith(':memory:');

    expect(adoptLegacyDatabase(target())).toBeNull();
    expect(readFileSync(target(), 'utf8')).toBe('nueva');
    expect(readFileSync(join(dir, 'recipeapp.db'), 'utf8')).toBe('vieja');
  });

  it('una BD en memoria o una URI no tienen de que heredar', async () => {
    const { adoptLegacyDatabase } = await dbModuleWith(':memory:');

    writeFileSync(join(dir, 'recipeapp.db'), 'vieja');
    expect(adoptLegacyDatabase(':memory:')).toBeNull();
    expect(adoptLegacyDatabase('file:./data/hogaria.sqlite?mode=memory')).toBeNull();
    expect(readFileSync(join(dir, 'recipeapp.db'), 'utf8')).toBe('vieja');
  });
});

describe('database SQL logging policy', () => {
  it('keeps development SQL logs off in demo mode', async () => {
    const { shouldLogSqlStatements } = await dbModuleWith(':memory:');

    expect(shouldLogSqlStatements({ NODE_ENV: 'development' })).toBe(true);
    expect(shouldLogSqlStatements({ NODE_ENV: 'development', HOGARIA_DEMO_MODE: '1' })).toBe(false);
    expect(shouldLogSqlStatements({ NODE_ENV: 'test', HOGARIA_DEMO_MODE: '1' })).toBe(false);
  });
});

describe('initializeDatabase con fichero heredado', () => {
  it('migra la unicidad de categorías al ámbito y conserva claves al reiniciar', async () => {
    const databaseFile = target();
    const previous = new Database(databaseFile);
    previous.exec(`
      CREATE TABLE pantry_categories (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        household_id TEXT,
        key TEXT NOT NULL,
        name TEXT NOT NULL,
        color TEXT NOT NULL DEFAULT '#8A8F98',
        description TEXT,
        parent_key TEXT,
        position INTEGER NOT NULL DEFAULT 0,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );
      CREATE UNIQUE INDEX idx_pantry_categories_key ON pantry_categories(user_id, key);
      INSERT INTO pantry_categories (id, user_id, household_id, key, name, color)
      VALUES ('legacy-category', 'legacy-user', 'old-home', 'vegetables', 'Mi huerto', '#123456');
    `);
    previous.close();

    let activeModule: DbModule | undefined;
    try {
      activeModule = await dbModuleWith(databaseFile);
      await activeModule.initializeDatabase();
      let db = activeModule.getDatabase();
      db.prepare('INSERT INTO households (id, name, invite_code) VALUES (?, ?, ?)').run(
        'old-home',
        'Casa anterior',
        'OLDHOME1'
      );
      db.prepare('INSERT INTO households (id, name, invite_code) VALUES (?, ?, ?)').run(
        'new-home',
        'Casa nueva',
        'NEWHOME1'
      );
      db.prepare(
        'INSERT INTO users (id, email, name, password_hash, household_id) VALUES (?, ?, ?, ?, ?)'
      ).run('legacy-user', 'legacy@hogaria.test', 'Usuario', 'hash', 'old-home');

      expect(
        db.prepare('SELECT name FROM pantry_categories WHERE id = ?').get('legacy-category')
      ).toEqual({ name: 'Mi huerto' });
      expect(
        db
          .prepare(
            "SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'idx_pantry_categories_key'"
          )
          .get()
      ).toBeUndefined();
      expect(
        db
          .prepare(
            "SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'idx_pantry_categories_scope_key'"
          )
          .get()
      ).toEqual({ name: 'idx_pantry_categories_scope_key' });

      const insert = db.prepare(
        `INSERT INTO pantry_categories (id, user_id, household_id, key, name, color)
         VALUES (?, 'legacy-user', ?, 'vegetables', 'Verduras', '#4CAF50')`
      );
      expect(() => insert.run('new-home-category', 'new-home')).not.toThrow();
      expect(() => insert.run('duplicate-new-home-category', 'new-home')).toThrow(
        /UNIQUE constraint/
      );

      activeModule.closeDatabase();
      activeModule = await dbModuleWith(databaseFile);
      await activeModule.initializeDatabase();
      db = activeModule.getDatabase();
      expect(
        db
          .prepare(
            "SELECT COUNT(*) AS count FROM pantry_categories WHERE user_id = 'legacy-user' AND key = 'vegetables'"
          )
          .get()
      ).toEqual({ count: 2 });
      expect(
        db
          .prepare(
            "SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'idx_pantry_categories_scope_key'"
          )
          .get()
      ).toEqual({ name: 'idx_pantry_categories_scope_key' });
    } finally {
      activeModule?.closeDatabase();
    }
  });

  it('añade claves idempotentes a meals legacy conservando la comida y crea las asignaciones aditivas', async () => {
    const databaseFile = target();
    const previous = new Database(databaseFile);
    previous.exec(`
      CREATE TABLE meals (
        id TEXT PRIMARY KEY,
        calendar_id TEXT NOT NULL,
        date DATE NOT NULL,
        meal_type TEXT NOT NULL,
        recipe_id TEXT,
        custom_meal TEXT,
        time TEXT,
        servings INTEGER DEFAULT 1,
        notes TEXT,
        completed INTEGER DEFAULT 0,
        completed_at DATETIME,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );
      INSERT INTO meals (id, calendar_id, date, meal_type, custom_meal, servings, notes)
      VALUES ('legacy-meal', 'legacy-calendar', '2026-10-14', 'dinner', 'Comida heredada', 3, 'nota antigua');
    `);
    previous.close();

    const mod = await dbModuleWith(databaseFile);
    let restarted: DbModule | undefined;
    try {
      await mod.initializeDatabase();
      const db = mod.getDatabase();
      expect(
        db
          .prepare(
            'SELECT id, custom_meal, servings, notes, source_proposal_id, proposal_id, recipe_snapshot FROM meals WHERE id = ?'
          )
          .get('legacy-meal')
      ).toEqual({
        id: 'legacy-meal',
        custom_meal: 'Comida heredada',
        servings: 3,
        notes: 'nota antigua',
        source_proposal_id: null,
        proposal_id: null,
        recipe_snapshot: null
      });
      expect(
        db
          .prepare(
            "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'meal_participants'"
          )
          .get()
      ).toEqual({ name: 'meal_participants' });
      const mealIndexes = db.prepare("PRAGMA index_list('meals')").all() as Array<{
        name: string;
        unique: number;
      }>;
      expect(mealIndexes.find(({ name }) => name === 'idx_meals_source_proposal')?.unique).toBe(1);
      expect(mealIndexes.find(({ name }) => name === 'idx_meals_proposal_group')?.unique).toBe(0);

      mod.closeDatabase();
      restarted = await dbModuleWith(databaseFile);
      await restarted.initializeDatabase();
      expect(
        restarted
          .getDatabase()
          .prepare(
            'SELECT id, source_proposal_id, proposal_id, recipe_snapshot FROM meals WHERE id = ?'
          )
          .get('legacy-meal')
      ).toEqual({
        id: 'legacy-meal',
        source_proposal_id: null,
        proposal_id: null,
        recipe_snapshot: null
      });
    } finally {
      restarted?.closeDatabase();
      mod.closeDatabase();
    }
  });

  it('recupera la unidad de los precios antiguos desde su ticket, sin resucitar los borrados', async () => {
    const databaseFile = target();
    const mod = await dbModuleWith(databaseFile);
    let restarted: DbModule | undefined;
    try {
      await mod.initializeDatabase();
      mod.getDatabase().exec(`
        INSERT INTO users (id, email, name, password_hash) VALUES ('u', 'u@example.test', 'U', 'x');
        INSERT INTO receipts (id, user_id, status, file_url, file_kind, file_name)
          VALUES ('r', 'u', 'confirmed', '/api/uploads/receipts/r.png', 'png', 'r.png');
        INSERT INTO receipt_items (id, receipt_id, name, quantity, unit, category, price_minor) VALUES
          ('i1', 'r', 'Magra de jamón', 0.24, 'kg', 'meat', 214),
          ('i2', 'r', 'Precio borrado', 1, 'ud', 'other', 100);
        INSERT INTO price_observations
          (id, user_id, product_key, product_name, price_minor, quantity, source, receipt_id) VALUES
          ('p1', 'u', 'magra jamon', 'Magra de jamón', 214, 0.24, 'receipt', 'r'),
          ('p2', 'u', 'manual', 'Manual', 100, 1, 'manual', NULL);
      `);
      mod.closeDatabase();
      restarted = await dbModuleWith(databaseFile);
      await restarted.initializeDatabase();
      expect(
        restarted.getDatabase().prepare('SELECT id, unit FROM price_observations ORDER BY id').all()
      ).toEqual([
        { id: 'p1', unit: 'kg' },
        { id: 'p2', unit: null }
      ]);
    } finally {
      restarted?.closeDatabase();
      mod.closeDatabase();
    }
  });

  it('añade metadatos del libro a recetas legacy sin alterar su contenido', async () => {
    const databaseFile = target();
    const previous = new Database(databaseFile);
    previous.exec(`
      CREATE TABLE recipes (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        difficulty TEXT DEFAULT 'medium',
        cuisine TEXT,
        author_id TEXT,
        is_public INTEGER DEFAULT 0,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );
      INSERT INTO recipes (id, name, cuisine, author_id)
      VALUES ('legacy-recipe', 'Receta heredada', 'regional', 'old-owner');
    `);
    previous.close();

    const mod = await dbModuleWith(databaseFile);
    try {
      await mod.initializeDatabase();
      const recipe = mod
        .getDatabase()
        .prepare(
          'SELECT id, name, cuisine, country_code, catalog_key, source_attribution, recipe_guidance, image_attribution FROM recipes WHERE id = ?'
        )
        .get('legacy-recipe');
      const columns = mod.getDatabase().prepare('PRAGMA table_info(recipes)').all() as {
        name: string;
      }[];

      expect(recipe).toEqual({
        id: 'legacy-recipe',
        name: 'Receta heredada',
        cuisine: 'regional',
        country_code: null,
        catalog_key: null,
        source_attribution: null,
        recipe_guidance: null,
        image_attribution: null
      });
      expect(columns.map(({ name }) => name)).toEqual(
        expect.arrayContaining([
          'country_code',
          'catalog_key',
          'source_attribution',
          'recipe_guidance',
          'image_attribution'
        ])
      );
      expect(
        mod
          .getDatabase()
          .prepare(
            "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'recipe_image_assets'"
          )
          .get()
      ).toEqual({ name: 'recipe_image_assets' });
    } finally {
      mod.closeDatabase();
    }
    // La inicializacion ejecuta muchas migraciones historicas y puede superar el
    // timeout por defecto mientras corre el resto de la suite en paralelo.
  }, 30_000);

  it('anade purchase_date a recibos antiguos sin inventar una fecha de compra', async () => {
    const databaseFile = target();
    const previous = new Database(databaseFile);
    previous.exec(`
      CREATE TABLE receipts (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        store TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );
      INSERT INTO receipts (id, user_id, store, created_at)
      VALUES ('old-receipt', 'synthetic-user', 'Tienda antigua', '2024-02-29 12:30:00');
    `);
    previous.close();

    const mod = await dbModuleWith(databaseFile);
    try {
      await mod.initializeDatabase();

      const receipt = mod
        .getDatabase()
        .prepare(
          'SELECT id, store, created_at, purchase_date, store_manual, purchase_date_manual, ai_output_language FROM receipts WHERE id = ?'
        )
        .get('old-receipt');
      expect(receipt).toEqual({
        id: 'old-receipt',
        store: 'Tienda antigua',
        created_at: '2024-02-29 12:30:00',
        purchase_date: null,
        store_manual: 0,
        purchase_date_manual: 0,
        ai_output_language: 'es'
      });
    } finally {
      mod.closeDatabase();
    }
  });

  it('corrige con la fecha del ticket los precios ya guardados y es idempotente', async () => {
    const databaseFile = target();
    let mod = await dbModuleWith(databaseFile);
    await mod.initializeDatabase();
    const seeded = mod.getDatabase();
    seeded.exec(`
      INSERT INTO users (id, email, name, password_hash)
      VALUES ('synthetic-user', 'synthetic@test.local', 'Synthetic', 'hash');
    `);
    const receipt = seeded.prepare(
      `INSERT INTO receipts (id, user_id, status, file_url, file_kind, purchase_date)
       VALUES (?, 'synthetic-user', 'confirmed', '/uploads/synthetic.png', 'png', ?)`
    );
    receipt.run('dated', '2026-01-05');
    receipt.run('undated', null);
    receipt.run('future', '2999-01-01');
    const price = seeded.prepare(
      `INSERT INTO price_observations
         (id, user_id, receipt_id, product_key, product_name, price_minor, quantity, source, observed_at)
       VALUES (?, 'synthetic-user', ?, 'milk', 'Milk', 100, 1, ?, '2026-01-30 10:00:00')`
    );
    price.run('dated', 'dated', 'receipt');
    price.run('future', 'future', 'receipt');
    price.run('manual', null, 'manual');
    price.run('undated', 'undated', 'receipt');
    mod.closeDatabase();

    for (let restart = 0; restart < 2; restart += 1) {
      mod = await dbModuleWith(databaseFile);
      try {
        await mod.initializeDatabase();
        expect(
          mod
            .getDatabase()
            .prepare('SELECT id, observed_at FROM price_observations ORDER BY id')
            .all()
        ).toEqual([
          { id: 'dated', observed_at: '2026-01-05' },
          { id: 'future', observed_at: '2026-01-30 10:00:00' },
          { id: 'manual', observed_at: '2026-01-30 10:00:00' },
          { id: 'undated', observed_at: '2026-01-30 10:00:00' }
        ]);
      } finally {
        mod.closeDatabase();
      }
    }
  });

  it('iguala al arrancar la tienda de los precios con la de su ticket confirmado', async () => {
    const databaseFile = target();
    let mod = await dbModuleWith(databaseFile);
    await mod.initializeDatabase();
    mod.getDatabase().exec(`
      INSERT INTO users (id, email, name, password_hash)
      VALUES ('synthetic-user', 'synthetic@test.local', 'Synthetic', 'hash');
      INSERT INTO receipts (id, user_id, status, store, store_id, file_url, file_kind) VALUES
        ('corrected', 'synthetic-user', 'confirmed', ' New ', 'new', '/uploads/a.png', 'png'),
        ('unlinked', 'synthetic-user', 'confirmed', 'New', NULL, '/uploads/b.png', 'png');
      INSERT INTO price_observations
        (id, user_id, receipt_id, product_key, product_name, price_minor, store_id, store_name, source)
      VALUES
        ('corrected', 'synthetic-user', 'corrected', 'milk', 'Milk', 100, 'old', 'Old', 'receipt'),
        ('manual', 'synthetic-user', NULL, 'milk', 'Milk', 100, 'old', 'Old', 'manual'),
        ('unlinked', 'synthetic-user', 'unlinked', 'milk', 'Milk', 100, 'old', 'Old', 'receipt');
    `);
    mod.closeDatabase();

    for (let restart = 0; restart < 2; restart += 1) {
      mod = await dbModuleWith(databaseFile);
      try {
        await mod.initializeDatabase();
        expect(
          mod
            .getDatabase()
            .prepare('SELECT id, store_id, store_name FROM price_observations ORDER BY id')
            .all()
        ).toEqual([
          { id: 'corrected', store_id: 'new', store_name: 'New' },
          { id: 'manual', store_id: 'old', store_name: 'Old' },
          { id: 'unlinked', store_id: 'old', store_name: 'Old' }
        ]);
      } finally {
        mod.closeDatabase();
      }
    }
  });

  it('renombra antes de abrir y migra la adoptada, sin perder filas', async () => {
    const legacy = join(dir, 'recipeapp.db');
    const handle = new Database(legacy);
    handle.exec("CREATE TABLE t (v TEXT); INSERT INTO t VALUES ('de la version anterior')");
    handle.close();

    const mod = await dbModuleWith(target());
    await mod.initializeDatabase();

    expect(existsSync(legacy)).toBe(false);
    expect(existsSync(target())).toBe(true);

    const db = mod.getDatabase();
    expect(db.prepare('SELECT v FROM t').get()).toEqual({ v: 'de la version anterior' });
    // Las tablas de la app se crean encima de la heredada (CREATE TABLE IF NOT EXISTS).
    expect(db.prepare('SELECT COUNT(*) as c FROM users').get()).toEqual({ c: 0 });

    mod.closeDatabase();
  });

  it('deja de llamarse recipeapp y se cierra sin dejar el handle abierto', async () => {
    const mod = await dbModuleWith(target());
    await mod.initializeDatabase();

    expect(existsSync(target())).toBe(true);
    expect(existsSync(join(dir, 'recipeapp.db'))).toBe(false);

    mod.closeDatabase();
    expect(() => mod.getDatabase().prepare('SELECT 1').get()).toThrow();
  });

  it('elige al admin elegible más antiguo en hogares legacy de forma estable e idempotente', async () => {
    const databaseFile = target();
    const previous = new Database(databaseFile);
    previous.exec(`
      CREATE TABLE households (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        invite_code TEXT UNIQUE NOT NULL,
        shared_pantry INTEGER DEFAULT 1,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );
      CREATE TABLE users (
        id TEXT PRIMARY KEY,
        email TEXT UNIQUE NOT NULL,
        name TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        avatar TEXT,
        household_id TEXT,
        cooking_level TEXT DEFAULT 'beginner',
        preferences TEXT DEFAULT '{}',
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );
      CREATE TABLE household_members (
        id TEXT PRIMARY KEY,
        household_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        role TEXT DEFAULT 'member',
        joined_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(household_id, user_id)
      );
      CREATE TABLE ai_configs (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        name TEXT NOT NULL,
        provider TEXT,
        base_url TEXT NOT NULL,
        api_key TEXT NOT NULL,
        model TEXT NOT NULL,
        is_active INTEGER DEFAULT 1,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );
      CREATE TABLE ai_jobs (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        kind TEXT NOT NULL DEFAULT 'receipt',
        status TEXT NOT NULL DEFAULT 'queued',
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );

      INSERT INTO households (id, name, invite_code) VALUES
        ('legacy-house', 'Hogar antiguo', 'LEGACY01'),
        ('copy-house', 'Segunda casa del admin', 'COPY0001'),
        ('empty-admin-house', 'Sin administrador', 'NOADMIN1');
      INSERT INTO users (id, email, name, password_hash, household_id) VALUES
        ('member-first', 'member-first@test.invalid', 'Member', '', 'legacy-house'),
        ('admin-z', 'admin-z@test.invalid', 'Admin Z', '', 'legacy-house'),
        ('admin-a', 'admin-a@test.invalid', 'Admin A', '', 'legacy-house'),
        ('admin-newer', 'admin-newer@test.invalid', 'Admin newer', '', 'legacy-house'),
        ('only-member', 'only-member@test.invalid', 'Only member', '', 'empty-admin-house');
      UPDATE users SET preferences = '{"mealTimes":{"dinner":"19:00"},"mealPlan":{"dinner":false}}'
        WHERE id = 'member-first';
      INSERT INTO household_members (id, household_id, user_id, role, joined_at) VALUES
        ('member-row', 'legacy-house', 'member-first', 'member', '2019-01-01 00:00:00'),
        ('admin-z-row', 'legacy-house', 'admin-z', 'admin', '2020-01-01 00:00:00'),
        ('admin-a-row', 'legacy-house', 'admin-a', 'admin', '2020-01-01 00:00:00'),
        ('admin-newer-row', 'legacy-house', 'admin-newer', 'admin', '2021-01-01 00:00:00'),
        ('admin-a-copy-row', 'copy-house', 'admin-a', 'admin', '2022-01-01 00:00:00'),
        ('only-member-row', 'empty-admin-house', 'only-member', 'member', '2018-01-01 00:00:00');
      INSERT INTO ai_configs (id, user_id, name, provider, base_url, api_key, model, is_active)
        VALUES ('historic-config', 'admin-a', 'Existing config', 'custom', 'http://127.0.0.1', 'synthetic-key', 'test-model', 1),
               ('historic-alt', 'admin-a', 'Personal alternative', 'custom', 'http://127.0.0.2', 'other-key', 'other-model', 0);
      INSERT INTO ai_jobs (id, user_id, kind, status, created_at)
        VALUES ('historic-job', 'member-first', 'custom', 'done', '2020-02-03 04:05:06');
    `);
    previous.close();

    const mod = await dbModuleWith(databaseFile);
    let restarted: DbModule | undefined;
    try {
      await mod.initializeDatabase();
      const db = mod.getDatabase();
      expect(
        db.prepare('SELECT ai_owner_user_id FROM households WHERE id = ?').get('legacy-house')
      ).toEqual({ ai_owner_user_id: 'admin-a' });
      expect(
        db.prepare('SELECT ai_owner_user_id FROM households WHERE id = ?').get('empty-admin-house')
      ).toEqual({ ai_owner_user_id: null });
      expect(
        db
          .prepare('SELECT MIN(is_active) AS min, MAX(is_active) AS max FROM household_members')
          .get()
      ).toEqual({ min: 1, max: 1 });
      expect(
        db
          .prepare(
            `SELECT h.meal_planning_preferences AS household_preferences,
                    hm.meal_planning_preferences AS member_preferences
               FROM households h
               JOIN household_members hm ON hm.household_id = h.id
              WHERE h.id = 'legacy-house' AND hm.user_id = 'member-first'`
          )
          .get()
      ).toEqual({ household_preferences: '{}', member_preferences: '{}' });
      db.prepare('UPDATE households SET meal_planning_preferences = ? WHERE id = ?').run(
        '{"objective":{"goals":["variety"]}}',
        'legacy-house'
      );
      db.prepare(
        'UPDATE household_members SET meal_planning_preferences = ? WHERE user_id = ?'
      ).run('{"goalOverrideEnabled":true}', 'member-first');

      const configsBeforeRestart = db
        .prepare(
          'SELECT id, user_id, household_id, name, api_key, model, is_active FROM ai_configs ORDER BY id'
        )
        .all();
      const jobsBeforeRestart = db
        .prepare('SELECT id, user_id, kind, status, created_at FROM ai_jobs ORDER BY id')
        .all();
      expect(
        (configsBeforeRestart as Array<Record<string, unknown>>).filter(
          (row) => row.household_id === null
        )
      ).toEqual([
        {
          id: 'historic-alt',
          user_id: 'admin-a',
          household_id: null,
          name: 'Personal alternative',
          api_key: 'other-key',
          model: 'other-model',
          is_active: 0
        },
        {
          id: 'historic-config',
          user_id: 'admin-a',
          household_id: null,
          name: 'Existing config',
          api_key: 'synthetic-key',
          model: 'test-model',
          is_active: 1
        }
      ]);
      const homeCopies = (configsBeforeRestart as Array<Record<string, unknown>>).filter(
        (row) => row.household_id !== null
      );
      expect(homeCopies).toHaveLength(2);
      expect(new Set(homeCopies.map((row) => row.id)).size).toBe(2);
      expect(homeCopies.map((row) => row.household_id).sort()).toEqual([
        'copy-house',
        'legacy-house'
      ]);
      for (const copy of homeCopies) {
        expect(copy).toMatchObject({
          user_id: 'admin-a',
          name: 'Existing config',
          api_key: 'synthetic-key',
          model: 'test-model',
          is_active: 1
        });
        expect(copy.id).not.toBe('historic-config');
      }
      expect(
        db
          .prepare('SELECT COUNT(*) AS n FROM ai_configs WHERE household_id = ?')
          .get('empty-admin-house')
      ).toEqual({ n: 0 });
      expect(jobsBeforeRestart).toEqual([
        {
          id: 'historic-job',
          user_id: 'member-first',
          kind: 'custom',
          status: 'done',
          created_at: '2020-02-03 04:05:06'
        }
      ]);

      mod.closeDatabase();
      restarted = await dbModuleWith(databaseFile);
      await restarted.initializeDatabase();
      const restartedDb = restarted.getDatabase();
      expect(
        restartedDb.prepare('SELECT id, ai_owner_user_id FROM households ORDER BY id').all()
      ).toEqual([
        { id: 'copy-house', ai_owner_user_id: 'admin-a' },
        { id: 'empty-admin-house', ai_owner_user_id: null },
        { id: 'legacy-house', ai_owner_user_id: 'admin-a' }
      ]);
      expect(
        restartedDb
          .prepare(
            `SELECT h.meal_planning_preferences AS household_preferences,
                    hm.meal_planning_preferences AS member_preferences
               FROM households h
               JOIN household_members hm ON hm.household_id = h.id
              WHERE h.id = 'legacy-house' AND hm.user_id = 'member-first'`
          )
          .get()
      ).toEqual({
        household_preferences: '{"objective":{"goals":["variety"]}}',
        member_preferences: '{"goalOverrideEnabled":true}'
      });
      expect(
        restartedDb.prepare('SELECT preferences FROM users WHERE id = ?').get('member-first')
      ).toEqual({
        preferences: '{"mealTimes":{"dinner":"19:00"},"mealPlan":{"dinner":false}}'
      });
      expect(
        restartedDb
          .prepare('SELECT MIN(is_active) AS min, MAX(is_active) AS max FROM household_members')
          .get()
      ).toEqual({ min: 1, max: 1 });
      expect(
        restartedDb
          .prepare(
            'SELECT id, user_id, household_id, name, api_key, model, is_active FROM ai_configs ORDER BY id'
          )
          .all()
      ).toEqual(configsBeforeRestart);
      expect(
        restartedDb
          .prepare('SELECT id, user_id, kind, status, created_at FROM ai_jobs ORDER BY id')
          .all()
      ).toEqual(jobsBeforeRestart);
    } finally {
      restarted?.closeDatabase();
      mod.closeDatabase();
    }
    // This scenario performs two full legacy migrations and can exceed 5 s under parallel load.
  }, 30_000);

  it('añade recurrence_rule a una tabla legacy conservando la fila, recurrencia y excepciones', async () => {
    const databaseFile = target();
    const previous = new Database(databaseFile);
    previous.exec(`
      CREATE TABLE calendar_events (
        id TEXT PRIMARY KEY,
        household_id TEXT,
        user_id TEXT NOT NULL,
        title TEXT NOT NULL,
        kind TEXT NOT NULL DEFAULT 'other',
        date DATE NOT NULL,
        start_time TEXT,
        end_time TEXT,
        all_day INTEGER NOT NULL DEFAULT 0,
        color TEXT,
        notes TEXT,
        location TEXT,
        recurrence TEXT NOT NULL DEFAULT 'none',
        exceptions TEXT NOT NULL DEFAULT '[]',
        source TEXT NOT NULL DEFAULT 'user',
        source_id TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );
      INSERT INTO calendar_events (id, user_id, title, kind, date, recurrence, exceptions)
      VALUES ('legacy-series', 'synthetic-user', 'Legacy event', 'home', '2026-03-05', 'weekly', '["2026-03-12"]');
    `);
    previous.close();

    const mod = await dbModuleWith(databaseFile);
    let restarted: DbModule | undefined;
    try {
      await mod.initializeDatabase();
      const db = mod.getDatabase();
      const columns = db.prepare('PRAGMA table_info(calendar_events)').all() as { name: string }[];
      expect(columns.some((column) => column.name === 'recurrence_rule')).toBe(true);
      expect(
        db
          .prepare(
            'SELECT id, recurrence, recurrence_rule, exceptions FROM calendar_events WHERE id = ?'
          )
          .get('legacy-series')
      ).toEqual({
        id: 'legacy-series',
        recurrence: 'weekly',
        recurrence_rule: null,
        exceptions: '["2026-03-12"]'
      });

      mod.closeDatabase();
      restarted = await dbModuleWith(databaseFile);
      await restarted.initializeDatabase();
      expect(
        restarted
          .getDatabase()
          .prepare(
            'SELECT id, recurrence, recurrence_rule, exceptions FROM calendar_events WHERE id = ?'
          )
          .get('legacy-series')
      ).toEqual({
        id: 'legacy-series',
        recurrence: 'weekly',
        recurrence_rule: null,
        exceptions: '["2026-03-12"]'
      });
    } finally {
      restarted?.closeDatabase();
      mod.closeDatabase();
    }
  });
});

describe('AI connection-test restart recovery', () => {
  it('adds durable result columns and closes a testing row as interrupted after restart', async () => {
    const databaseFile = target();
    const mod = await dbModuleWith(databaseFile);
    let restarted: DbModule | undefined;
    try {
      await mod.initializeDatabase();
      const db = mod.getDatabase();
      // Simulate a deployed legacy ai_configs table from before the background-test columns.
      db.exec(
        'ALTER TABLE ai_configs DROP COLUMN test_started_at; ALTER TABLE ai_configs DROP COLUMN test_latency_ms'
      );
      db.exec(
        'ALTER TABLE ai_jobs DROP COLUMN provider_response_id; ALTER TABLE ai_jobs DROP COLUMN provider_transport; ALTER TABLE ai_jobs DROP COLUMN provider_http_status; ALTER TABLE ai_jobs DROP COLUMN elapsed_ms; ALTER TABLE ai_jobs DROP COLUMN diagnostic_stage; ALTER TABLE ai_jobs DROP COLUMN dismissed_at; ALTER TABLE ai_jobs DROP COLUMN provider_error_type; ALTER TABLE ai_jobs DROP COLUMN provider_error_code; ALTER TABLE ai_jobs DROP COLUMN provider_error_param; ALTER TABLE ai_jobs DROP COLUMN worker_trace_json'
      );
      db.prepare('INSERT INTO users (id, email, name, password_hash) VALUES (?, ?, ?, ?)').run(
        'connection-test-user',
        'connection-test@test.invalid',
        'Connection test',
        'synthetic-hash'
      );
      db.prepare(
        `INSERT INTO ai_configs
          (id, user_id, name, base_url, api_key, model, test_status)
         VALUES (?, ?, ?, ?, ?, ?, 'testing')`
      ).run(
        'connection-test-config',
        'connection-test-user',
        'Synthetic config',
        'https://provider.invalid/v1',
        'synthetic-secret',
        'synthetic-model'
      );

      const legacyColumns = db.prepare('PRAGMA table_info(ai_configs)').all() as { name: string }[];
      const legacyJobColumns = db.prepare('PRAGMA table_info(ai_jobs)').all() as { name: string }[];
      expect(legacyColumns.map((column) => column.name)).not.toContain('test_started_at');
      expect(legacyColumns.map((column) => column.name)).not.toContain('test_latency_ms');
      expect(legacyJobColumns.map((column) => column.name)).not.toContain('provider_response_id');
      expect(legacyJobColumns.map((column) => column.name)).not.toContain('worker_trace_json');

      mod.closeDatabase();
      restarted = await dbModuleWith(databaseFile);
      await restarted.initializeDatabase();
      const migratedColumns = restarted
        .getDatabase()
        .prepare('PRAGMA table_info(ai_configs)')
        .all() as { name: string }[];
      const migratedJobColumns = restarted
        .getDatabase()
        .prepare('PRAGMA table_info(ai_jobs)')
        .all() as { name: string }[];
      expect(migratedColumns.map((column) => column.name)).toContain('test_started_at');
      expect(migratedColumns.map((column) => column.name)).toContain('test_latency_ms');
      expect(migratedJobColumns.map((column) => column.name)).toEqual(
        expect.arrayContaining([
          'provider_response_id',
          'provider_transport',
          'provider_http_status',
          'elapsed_ms',
          'diagnostic_stage',
          'dismissed_at',
          'provider_error_type',
          'provider_error_code',
          'provider_error_param',
          'worker_trace_json'
        ])
      );
      const recovered = restarted
        .getDatabase()
        .prepare(
          'SELECT test_status, test_error, test_started_at, test_latency_ms FROM ai_configs WHERE id = ?'
        )
        .get('connection-test-config') as {
        test_status: string | null;
        test_error: string | null;
        test_started_at: string | null;
        test_latency_ms: number | null;
      };
      expect(recovered).toMatchObject({
        test_status: 'interrupted',
        test_error: 'Connection test interrupted after server restart',
        test_started_at: null,
        test_latency_ms: null
      });
    } finally {
      restarted?.closeDatabase();
      mod.closeDatabase();
    }
  });
});

describe('receipt promotion and store location schema', () => {
  it('creates nullable discount, branch and receipt-location columns', async () => {
    const mod = await dbModuleWith(target());
    try {
      await mod.initializeDatabase();
      const db = mod.getDatabase();
      const columns = (table: string) =>
        (db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map(
          (column) => column.name
        );

      expect(columns('receipt_items')).toEqual(
        expect.arrayContaining([
          'discount_kind',
          'discount_value_minor',
          'discount_percent_bps',
          'discount_units'
        ])
      );
      expect(columns('receipts')).toEqual(
        expect.arrayContaining([
          'store_id',
          'store_address',
          'store_address_manual',
          'store_latitude',
          'store_longitude',
          'store_attribution',
          'store_attribution_url'
        ])
      );
      expect(columns('stores')).toEqual(
        expect.arrayContaining([
          'address',
          'normalized_address',
          'latitude',
          'longitude',
          'attribution',
          'attribution_url'
        ])
      );
      expect(columns('price_observations')).toEqual(
        expect.arrayContaining(['store_id', 'receipt_id'])
      );
    } finally {
      mod.closeDatabase();
    }
  });

  it('migrates legacy shopping items with existing rows and stays idempotent', async () => {
    const databaseFile = target();
    let mod: DbModule | undefined;
    try {
      mod = await dbModuleWith(databaseFile);
      await mod.initializeDatabase();
      const db = mod.getDatabase();
      db.prepare('INSERT INTO users (id, email, name, password_hash) VALUES (?, ?, ?, ?)').run(
        'legacy-shopping-user',
        'legacy-shopping@hogaria.test',
        'Legacy shopping',
        'hash'
      );
      db.prepare('INSERT INTO shopping_lists (id, user_id, name) VALUES (?, ?, ?)').run(
        'legacy-shopping-list',
        'legacy-shopping-user',
        'Lista anterior'
      );
      db.prepare(
        `INSERT INTO shopping_list_items (id, list_id, name, product_key, quantity, checked)
         VALUES (?, ?, ?, ?, ?, ?)`
      ).run('legacy-shopping-item', 'legacy-shopping-list', 'Leche', 'leche', 2, 1);

      db.exec(`
        ALTER TABLE shopping_list_items DROP COLUMN location_store_id;
        ALTER TABLE shopping_list_items DROP COLUMN location_name;
        ALTER TABLE shopping_list_items DROP COLUMN location_address;
        ALTER TABLE shopping_list_items DROP COLUMN location_latitude;
        ALTER TABLE shopping_list_items DROP COLUMN location_longitude;
        ALTER TABLE shopping_list_items DROP COLUMN location_attribution;
        ALTER TABLE shopping_list_items DROP COLUMN location_attribution_url;
        ALTER TABLE shopping_list_items DROP COLUMN location_source;
        ALTER TABLE shopping_list_items DROP COLUMN location_updated_at;
      `);
      mod.closeDatabase();

      mod = await dbModuleWith(databaseFile);
      await mod.initializeDatabase();
      const migratedDb = mod.getDatabase();
      const columns = (
        migratedDb.prepare('PRAGMA table_info(shopping_list_items)').all() as {
          name: string;
        }[]
      ).map((column) => column.name);
      expect(columns).toEqual(
        expect.arrayContaining([
          'location_store_id',
          'location_name',
          'location_address',
          'location_latitude',
          'location_longitude',
          'location_attribution',
          'location_attribution_url',
          'location_source',
          'location_updated_at'
        ])
      );
      expect(
        migratedDb
          .prepare(
            `SELECT id, name, product_key, quantity, checked, location_name, location_latitude
             FROM shopping_list_items WHERE id = ?`
          )
          .get('legacy-shopping-item')
      ).toEqual({
        id: 'legacy-shopping-item',
        name: 'Leche',
        product_key: 'leche',
        quantity: 2,
        checked: 1,
        location_name: null,
        location_latitude: null
      });

      mod.closeDatabase();
      mod = await dbModuleWith(databaseFile);
      await mod.initializeDatabase();
      expect(
        mod
          .getDatabase()
          .prepare('SELECT id, name FROM shopping_list_items WHERE id = ?')
          .get('legacy-shopping-item')
      ).toEqual({ id: 'legacy-shopping-item', name: 'Leche' });
    } finally {
      mod?.closeDatabase();
    }
  });

  it('adds the new location columns to a legacy database without guessing branches or losing receipt data', async () => {
    const databaseFile = target();
    let mod: DbModule | undefined;
    try {
      mod = await dbModuleWith(databaseFile);
      await mod.initializeDatabase();
      let db = mod.getDatabase();
      db.prepare('INSERT INTO users (id, email, name, password_hash) VALUES (?, ?, ?, ?)').run(
        'legacy-receipt-user',
        'legacy-receipt@hogaria.test',
        'Legacy',
        'hash'
      );
      db.prepare('INSERT INTO stores (id, user_id, name) VALUES (?, ?, ?)').run(
        'legacy-store',
        'legacy-receipt-user',
        'Mercadona'
      );
      db.prepare(
        `INSERT INTO receipts (id, user_id, status, store, file_url, file_kind)
         VALUES (?, ?, 'confirmed', ?, ?, 'png')`
      ).run('legacy-receipt', 'legacy-receipt-user', 'Mercadona', '/uploads/legacy.png');
      db.prepare(
        `INSERT INTO receipt_items (id, receipt_id, name, quantity, offer_buy, offer_take)
         VALUES (?, ?, ?, ?, ?, ?)`
      ).run('legacy-receipt-line', 'legacy-receipt', 'Producto legacy', 2, 3, 2);
      db.prepare(
        `INSERT INTO price_observations
           (id, user_id, product_key, product_name, store_name, price_minor, quantity, source)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'receipt')`
      ).run(
        'legacy-receipt-price',
        'legacy-receipt-user',
        'producto-legacy',
        'Producto legacy',
        'Mercadona',
        399,
        2
      );

      // Model the deployed pre-location schema; indexes that depend on new columns must go first.
      db.exec(`
        DROP INDEX idx_stores_branch_scope;
        DROP INDEX idx_price_observations_store;
        DROP INDEX idx_price_observations_receipt;
        ALTER TABLE receipts DROP COLUMN store_id;
        ALTER TABLE receipts DROP COLUMN store_address;
        ALTER TABLE receipts DROP COLUMN store_address_manual;
        ALTER TABLE receipts DROP COLUMN store_latitude;
        ALTER TABLE receipts DROP COLUMN store_longitude;
        ALTER TABLE receipts DROP COLUMN store_attribution;
        ALTER TABLE receipts DROP COLUMN store_attribution_url;
        ALTER TABLE receipt_items DROP COLUMN discount_kind;
        ALTER TABLE receipt_items DROP COLUMN discount_value_minor;
        ALTER TABLE receipt_items DROP COLUMN discount_percent_bps;
        ALTER TABLE receipt_items DROP COLUMN discount_units;
        ALTER TABLE stores DROP COLUMN address;
        ALTER TABLE stores DROP COLUMN normalized_address;
        ALTER TABLE stores DROP COLUMN latitude;
        ALTER TABLE stores DROP COLUMN longitude;
        ALTER TABLE stores DROP COLUMN attribution;
        ALTER TABLE stores DROP COLUMN attribution_url;
        ALTER TABLE price_observations DROP COLUMN store_id;
        ALTER TABLE price_observations DROP COLUMN receipt_id;
      `);
      mod.closeDatabase();

      mod = await dbModuleWith(databaseFile);
      await mod.initializeDatabase();
      db = mod.getDatabase();

      expect(
        db
          .prepare(
            `SELECT store, store_id, store_address, store_address_manual FROM receipts WHERE id = ?`
          )
          .get('legacy-receipt')
      ).toEqual({
        store: 'Mercadona',
        store_id: null,
        store_address: null,
        store_address_manual: 0
      });
      expect(
        db
          .prepare(
            'SELECT name, offer_buy, offer_take, discount_kind FROM receipt_items WHERE id = ?'
          )
          .get('legacy-receipt-line')
      ).toEqual({ name: 'Producto legacy', offer_buy: 3, offer_take: 2, discount_kind: null });
      expect(
        db
          .prepare(
            `SELECT store_id, receipt_id, store_name, price_minor, quantity
           FROM price_observations WHERE id = ?`
          )
          .get('legacy-receipt-price')
      ).toEqual({
        store_id: null,
        receipt_id: null,
        store_name: 'Mercadona',
        price_minor: 399,
        quantity: 2
      });
      expect(
        db.prepare('SELECT id, name, address FROM stores WHERE id = ?').get('legacy-store')
      ).toEqual({ id: 'legacy-store', name: 'Mercadona', address: null });
    } finally {
      mod?.closeDatabase();
    }
  });
});
