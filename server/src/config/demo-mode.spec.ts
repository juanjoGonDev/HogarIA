import { mkdirSync, mkdtempSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createAiPersonaSeedPlan } from '../../../scripts/ai-persona-seeds.mjs';
import {
  DEMO_DATABASE_PATH,
  acquireDemoDatabaseLock,
  assertDemoDatabaseSelection,
  isDemoProfileAccessEnabled,
  isDemoShutdownMessage,
  resetDemoDatabase,
  resolveDemoDatabasePath
} from './demo-mode.js';
import {
  DEMO_SEED_MARKER_CONTENT,
  DEMO_SEED_RUN_ID,
  getDemoAiProviderSeedState,
  getDemoPlanSeedDate,
  getDemoSeedState,
  writeDemoPlanSeedMarker,
  writeDemoSeedMarker
} from './demo-seed.js';
import {
  DEMO_AI_CONFIG_NAME,
  DEMO_AI_FUNCTION_KEYS
} from '../../../scripts/demo-webapi-provider.mjs';

const DEMO_AI_BASE_URL = 'http://127.0.0.1:3001/v1';
const DEMO_AI_API_KEY = 'synthetic-demo-webapi-key-sentinel-000000000000';

describe('demo database selection', () => {
  let projectRoot: string;

  beforeEach(() => {
    projectRoot = mkdtempSync(join(tmpdir(), 'hogaria-demo-test-'));
  });

  afterEach(() => {
    rmSync(projectRoot, { recursive: true, force: true });
  });

  it('allows the canonical database only with the explicit demo mode', () => {
    expect(() =>
      assertDemoDatabaseSelection({
        mode: '1',
        databasePath: DEMO_DATABASE_PATH
      })
    ).not.toThrow();
  });

  it('rejects enabling demo mode with the normal database', () => {
    expect(() =>
      assertDemoDatabaseSelection({
        mode: '1',
        databasePath: './data/hogaria.sqlite'
      })
    ).toThrow(/demo database path/i);
  });

  it('rejects the demo database from normal server mode', () => {
    expect(() =>
      assertDemoDatabaseSelection({
        mode: undefined,
        databasePath: DEMO_DATABASE_PATH
      })
    ).toThrow(/requires HOGARIA_DEMO_MODE=1/i);
  });

  it('keeps the normal database valid when demo mode is off', () => {
    expect(() =>
      assertDemoDatabaseSelection({
        mode: undefined,
        databasePath: './data/hogaria.sqlite'
      })
    ).not.toThrow();
  });

  it('enables profile access only for the managed demo database and explicit demo run', () => {
    const env = {
      NODE_ENV: 'development',
      HOGARIA_DEMO_MODE: '1',
      HOGARIA_DEMO_RUN: '1',
      DATABASE_PATH: resolveDemoDatabasePath(projectRoot)
    };

    expect(isDemoProfileAccessEnabled({ env, projectRoot })).toBe(true);
    expect(
      isDemoProfileAccessEnabled({ env: { ...env, HOGARIA_DEMO_RUN: '0' }, projectRoot })
    ).toBe(false);
    expect(
      isDemoProfileAccessEnabled({
        env: { ...env, DATABASE_PATH: join(projectRoot, 'data', 'hogaria.sqlite') },
        projectRoot
      })
    ).toBe(false);
    expect(
      isDemoProfileAccessEnabled({ env: { ...env, NODE_ENV: 'production' }, projectRoot })
    ).toBe(false);
  });

  it('allows profile access in an isolated E2E database only with its explicit supervisor marker', () => {
    const runDir = mkdtempSync(join(tmpdir(), 'hogaria-e2e-demo-profiles-'));
    try {
      const env = {
        NODE_ENV: 'development',
        HOGARIA_DEMO_PROFILE_E2E: '1',
        E2E_EXTERNAL_STACK: '1',
        E2E_RUN_DIR: runDir,
        DATABASE_PATH: join(runDir, 'hogaria.sqlite')
      };

      expect(isDemoProfileAccessEnabled({ env, systemTempRoot: tmpdir() })).toBe(true);
      expect(
        isDemoProfileAccessEnabled({
          env: { ...env, E2E_EXTERNAL_STACK: '0' },
          systemTempRoot: tmpdir()
        })
      ).toBe(false);
      expect(
        isDemoProfileAccessEnabled({
          env: { ...env, DATABASE_PATH: join(projectRoot, 'hogaria.sqlite') },
          systemTempRoot: tmpdir()
        })
      ).toBe(false);
      expect(
        isDemoProfileAccessEnabled({
          env: { ...env, NODE_ENV: 'production' },
          systemTempRoot: tmpdir()
        })
      ).toBe(false);
    } finally {
      rmSync(runDir, { recursive: true, force: true });
    }
  });

  it('requires an explicit test flag when exercising demo profiles against in-memory SQLite', () => {
    const env = { NODE_ENV: 'test', DATABASE_PATH: ':memory:' };
    expect(isDemoProfileAccessEnabled({ env, projectRoot })).toBe(false);
    expect(
      isDemoProfileAccessEnabled({
        env: { ...env, HOGARIA_DEMO_PROFILE_TEST: '1' },
        projectRoot
      })
    ).toBe(true);
  });

  it('resolves the database under the requested project root', () => {
    expect(resolveDemoDatabasePath(projectRoot)).toBe(
      join(projectRoot, '.tmp', 'ai-persona-demo', 'hogaria.sqlite')
    );
  });

  it('accepts only an explicit IPC shutdown message', () => {
    expect(isDemoShutdownMessage({ type: 'shutdown' })).toBe(true);
    for (const message of [undefined, null, 'shutdown', [], {}, { type: 'stop' }]) {
      expect(isDemoShutdownMessage(message)).toBe(false);
    }
  });

  it('resets only managed demo artifacts and preserves the local token constant', () => {
    const databasePath = resolveDemoDatabasePath(projectRoot);
    mkdirSync(join(projectRoot, '.tmp', 'ai-persona-demo'), { recursive: true });
    for (const suffix of ['', '-wal', '-shm', '-journal', '.seeded', '.planning-seeded']) {
      writeFileSync(databasePath + suffix, 'synthetic');
    }
    const unrelated = join(projectRoot, '.tmp', 'ai-persona-demo', 'keep.txt');
    writeFileSync(unrelated, 'keep');
    const tokenConstantPath = join(projectRoot, 'scripts', 'demo-webapi-token.local.mjs');
    mkdirSync(dirname(tokenConstantPath), { recursive: true });
    writeFileSync(tokenConstantPath, "export const DEMO_WEBAPI_TOKEN = 'synthetic-local-token';\n");

    resetDemoDatabase({ projectRoot });

    for (const suffix of ['', '-wal', '-shm', '-journal', '.seeded', '.planning-seeded']) {
      expect(existsSync(databasePath + suffix)).toBe(false);
    }
    expect(existsSync(unrelated)).toBe(true);
    expect(existsSync(tokenConstantPath)).toBe(true);
  });

  it('refuses to reset while another demo stack owns the database lock', () => {
    const databasePath = resolveDemoDatabasePath(projectRoot);
    mkdirSync(join(projectRoot, '.tmp', 'ai-persona-demo'), { recursive: true });
    writeFileSync(databasePath, 'do not delete');
    const release = acquireDemoDatabaseLock({ projectRoot });

    expect(() => resetDemoDatabase({ projectRoot })).toThrow(/already in use/i);
    expect(existsSync(databasePath)).toBe(true);
    release();
  });

  it('rejects ambiguous demo-mode values', () => {
    expect(() =>
      assertDemoDatabaseSelection({
        mode: 'true',
        databasePath: './data/hogaria.sqlite'
      })
    ).toThrow(/HOGARIA_DEMO_MODE/i);
  });
});

describe('demo seed lifecycle', () => {
  let projectRoot: string;

  beforeEach(() => {
    projectRoot = mkdtempSync(join(tmpdir(), 'hogaria-demo-seed-test-'));
  });

  afterEach(() => {
    rmSync(projectRoot, { recursive: true, force: true });
  });

  function createDatabase(personaCount: number, extraUsers = 0): string {
    const databasePath = resolveDemoDatabasePath(projectRoot);
    mkdirSync(dirname(databasePath), { recursive: true });
    const database = new Database(databasePath);
    database.exec('CREATE TABLE users (id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE)');
    const expectedEmails = createAiPersonaSeedPlan(DEMO_SEED_RUN_ID).users.map(
      ({ email }) => email
    );
    const insert = database.prepare('INSERT INTO users (id, email) VALUES (?, ?)');
    for (const email of expectedEmails.slice(0, personaCount)) insert.run(email, email);
    for (let index = 0; index < extraUsers; index += 1) {
      insert.run(`other-${index}`, `other-${index}@hogaria.test`);
    }
    database.close();
    return databasePath;
  }

  it('treats a missing or freshly initialized empty demo database as ready to seed', () => {
    expect(getDemoSeedState({ projectRoot })).toBe('empty');
    createDatabase(0);
    expect(getDemoSeedState({ projectRoot })).toBe('empty');
  });

  it('fails closed on partial profiles or a completed matrix without its marker', () => {
    createDatabase(1);
    expect(() => getDemoSeedState({ projectRoot })).toThrow(/partial|reset/i);

    rmSync(resolveDemoDatabasePath(projectRoot));
    createDatabase(10);
    expect(() => getDemoSeedState({ projectRoot })).toThrow(/partial|reset/i);
  });

  it('writes a non-secret marker only after all expected accounts exist and is idempotent to read', () => {
    createDatabase(9);
    expect(() => writeDemoSeedMarker({ projectRoot })).toThrow(/10 synthetic|complete/i);
    expect(existsSync(resolveDemoDatabasePath(projectRoot) + '.seeded')).toBe(false);

    rmSync(resolveDemoDatabasePath(projectRoot));
    createDatabase(10, 1);
    writeDemoSeedMarker({ projectRoot });

    const marker = readFileSync(resolveDemoDatabasePath(projectRoot) + '.seeded', 'utf8');
    expect(marker).toBe(DEMO_SEED_MARKER_CONTENT);
    expect(marker).not.toMatch(/password|token|prompt|response/i);
    expect(getDemoSeedState({ projectRoot })).toBe('seeded');
  });

  it('stores and reanchors only the demo plan marker after persona seeding', () => {
    createDatabase(10);
    expect(getDemoPlanSeedDate({ projectRoot })).toBeNull();
    expect(() => writeDemoPlanSeedMarker({ projectRoot, anchorDate: '2026-02-30' })).toThrow(
      /date|fecha/i
    );
    writeDemoSeedMarker({ projectRoot });

    writeDemoPlanSeedMarker({ projectRoot, anchorDate: '2026-11-28' });
    expect(getDemoPlanSeedDate({ projectRoot })).toBe('2026-11-28');
    writeDemoPlanSeedMarker({ projectRoot, anchorDate: '2026-11-29' });
    expect(getDemoPlanSeedDate({ projectRoot })).toBe('2026-11-29');

    const marker = readFileSync(resolveDemoDatabasePath(projectRoot) + '.planning-seeded', 'utf8');
    expect(marker).not.toMatch(/password|token|prompt|response/i);
  });

  it('records 14 days of lunch and dinner for every planning-active persona', () => {
    createDatabase(10);
    writeDemoSeedMarker({ projectRoot });
    writeDemoPlanSeedMarker({ projectRoot, anchorDate: '2026-11-28' });
    const marker = JSON.parse(
      readFileSync(resolveDemoDatabasePath(projectRoot) + '.planning-seeded', 'utf8')
    );
    const planningPersonas = createAiPersonaSeedPlan('demo').users.filter(({ modules }) =>
      modules.includes('meals')
    );
    expect(planningPersonas.length).toBeGreaterThan(1);
    expect(marker.slotCount).toBe(14 * 2 * planningPersonas.length);
  });

  it('rejects a legacy single-persona 21-day plan marker', () => {
    createDatabase(10);
    writeDemoSeedMarker({ projectRoot });
    writeFileSync(
      resolveDemoDatabasePath(projectRoot) + '.planning-seeded',
      JSON.stringify({ version: 1, runId: 'demo', anchorDate: '2026-11-28', slotCount: 42 })
    );
    expect(() => getDemoPlanSeedDate({ projectRoot })).toThrow(/marker/i);
  });

  it('fails closed when the demo plan marker is malformed', () => {
    createDatabase(10);
    writeFileSync(resolveDemoDatabasePath(projectRoot) + '.planning-seeded', '{bad-json');
    expect(() => getDemoPlanSeedDate({ projectRoot })).toThrow(/marker|seed/i);
  });

  it('recognizes all household configs only when bearer, URL and every function match', () => {
    const databasePath = resolveDemoDatabasePath(projectRoot);
    mkdirSync(dirname(databasePath), { recursive: true });
    const database = new Database(databasePath);
    database.exec(`
      CREATE TABLE households (id TEXT PRIMARY KEY, name TEXT NOT NULL);
      CREATE TABLE ai_configs (
        id TEXT PRIMARY KEY, household_id TEXT NOT NULL, name TEXT NOT NULL,
        provider TEXT NOT NULL, base_url TEXT NOT NULL, api_key TEXT NOT NULL, is_active INTEGER NOT NULL
      );
      CREATE TABLE ai_function_providers (
        household_id TEXT NOT NULL, function_key TEXT NOT NULL, config_id TEXT
      );
    `);
    const plan = createAiPersonaSeedPlan(DEMO_SEED_RUN_ID);
    const insertHousehold = database.prepare('INSERT INTO households (id, name) VALUES (?, ?)');
    const insertConfig = database.prepare(
      'INSERT INTO ai_configs (id, household_id, name, provider, base_url, api_key, is_active) VALUES (?, ?, ?, ?, ?, ?, 1)'
    );
    const insertAssignment = database.prepare(
      'INSERT INTO ai_function_providers (household_id, function_key, config_id) VALUES (?, ?, ?)'
    );
    for (const [index, household] of Object.values(plan.households).entries()) {
      const householdId = `home-${index}`;
      const configId = `config-${index}`;
      insertHousehold.run(householdId, household.name);
      insertConfig.run(
        configId,
        householdId,
        DEMO_AI_CONFIG_NAME,
        'openai',
        DEMO_AI_BASE_URL,
        DEMO_AI_API_KEY
      );
      for (const functionKey of DEMO_AI_FUNCTION_KEYS) {
        insertAssignment.run(householdId, functionKey, configId);
      }
    }
    database.close();

    expect(
      getDemoAiProviderSeedState({
        projectRoot,
        baseUrl: DEMO_AI_BASE_URL,
        apiKey: DEMO_AI_API_KEY
      })
    ).toBe('complete');
    expect(
      getDemoAiProviderSeedState({
        projectRoot,
        baseUrl: DEMO_AI_BASE_URL,
        apiKey: `${DEMO_AI_API_KEY}-rotated`
      })
    ).toBe('incomplete');
    const incomplete = new Database(databasePath);
    incomplete
      .prepare('UPDATE ai_function_providers SET config_id = NULL WHERE function_key = ?')
      .run(DEMO_AI_FUNCTION_KEYS[0]);
    incomplete.close();
    expect(
      getDemoAiProviderSeedState({
        projectRoot,
        baseUrl: DEMO_AI_BASE_URL,
        apiKey: DEMO_AI_API_KEY
      })
    ).toBe('incomplete');
  });

  it('rejects a marker whose format or matching synthetic accounts changed', () => {
    createDatabase(10);
    writeFileSync(resolveDemoDatabasePath(projectRoot) + '.seeded', '{"version":99}\n');
    expect(() => getDemoSeedState({ projectRoot })).toThrow(/marker|seed/i);

    rmSync(resolveDemoDatabasePath(projectRoot) + '.seeded');
    rmSync(resolveDemoDatabasePath(projectRoot));
    createDatabase(9);
    writeFileSync(resolveDemoDatabasePath(projectRoot) + '.seeded', DEMO_SEED_MARKER_CONTENT);
    expect(() => getDemoSeedState({ projectRoot })).toThrow(/marker|seed/i);
  });
});
