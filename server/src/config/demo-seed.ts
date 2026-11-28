import {
  closeSync,
  existsSync,
  lstatSync,
  openSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeSync
} from 'node:fs';
import { randomUUID } from 'node:crypto';
import Database from 'better-sqlite3';

import { createAiPersonaSeedPlan } from '../../../scripts/ai-persona-seeds.mjs';
import { isValidDemoPlanDate } from '../../../scripts/demo-meal-plan-seed.mjs';
import {
  DEMO_AI_CONFIG_NAME,
  DEMO_AI_FUNCTION_KEYS,
  DEMO_WEBAPI_TOKEN_NAME
} from '../../../scripts/demo-webapi-provider.mjs';
import { AI_FUNCTION_KEYS } from '../utils/ai-function-providers.js';
import { acquireDemoDatabaseLock, resolveDemoDatabasePath } from './demo-mode.js';

export const DEMO_SEED_RUN_ID = 'demo';
export const DEMO_SEED_MARKER_CONTENT =
  JSON.stringify({ version: 1, runId: DEMO_SEED_RUN_ID, personaCount: 10 }) + '\n';
export const DEMO_PLAN_SEED_SLOT_COUNT = 21 * 2;
const DEMO_WEBAPI_TOKEN_METADATA_VERSION = 1;
const DEMO_WEBAPI_TOKEN_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export interface DemoWebApiTokenMetadata {
  version: 1;
  tokenId: string;
  tokenName: string;
}

type DemoSeedState = 'empty' | 'seeded';

function assertRegularArtifact(path: string): boolean {
  let stats;
  try {
    stats = lstatSync(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw error;
  }
  if (stats.isSymbolicLink() || !stats.isFile() || stats.nlink !== 1) {
    throw new Error('A demo seed artifact is redirected or not a regular file.');
  }
  return true;
}

function expectedEmails(): string[] {
  return createAiPersonaSeedPlan(DEMO_SEED_RUN_ID).users.map(({ email }) => email);
}

function hasExpectedPersonas(database: Database.Database): boolean {
  const hasEmail = database.prepare('SELECT 1 FROM users WHERE email = ? LIMIT 1');
  return expectedEmails().every((email) => hasEmail.get(email) !== undefined);
}

function readUserCount(database: Database.Database): number {
  const result = database.prepare('SELECT COUNT(*) AS count FROM users').get() as {
    count: number;
  };
  return result.count;
}

export function getDemoSeedState({
  projectRoot = process.cwd()
}: {
  projectRoot?: string;
} = {}): DemoSeedState {
  const databasePath = resolveDemoDatabasePath(projectRoot);
  const markerPath = databasePath + '.seeded';
  const databaseExists = assertRegularArtifact(databasePath);
  const markerExists = assertRegularArtifact(markerPath);

  if (!databaseExists) {
    if (markerExists) throw new Error('The demo seed marker exists without its database.');
    return 'empty';
  }

  const database = new Database(databasePath, { readonly: true, fileMustExist: true });
  try {
    const markedSeed = markerExists;
    if (markedSeed) {
      const marker = readFileSync(markerPath, 'utf8');
      if (marker !== DEMO_SEED_MARKER_CONTENT || !hasExpectedPersonas(database)) {
        throw new Error('The demo seed marker does not match the expected synthetic profiles.');
      }
      return 'seeded';
    }

    if (readUserCount(database) === 0) return 'empty';
    throw new Error('The demo database contains unmarked or partial data; run demo:db:reset.');
  } finally {
    database.close();
  }
}

export function getDemoAiProviderSeedState({
  projectRoot = process.cwd(),
  baseUrl
}: {
  projectRoot?: string;
  baseUrl: string;
}): 'empty' | 'incomplete' | 'complete' {
  const databasePath = resolveDemoDatabasePath(projectRoot);
  if (!assertRegularArtifact(databasePath)) return 'empty';

  const database = new Database(databasePath, { readonly: true, fileMustExist: true });
  try {
    const requiredTables = ['households', 'ai_configs', 'ai_function_providers'];
    const availableTables = database
      .prepare(`SELECT name FROM sqlite_master WHERE type = 'table'`)
      .all() as Array<{ name: string }>;
    const tableNames = new Set(availableTables.map(({ name }) => name));
    const availableCount = requiredTables.filter((name) => tableNames.has(name)).length;
    if (availableCount === 0) return 'empty';
    if (availableCount !== requiredTables.length) return 'incomplete';

    const expectedHouseholds = Object.values(createAiPersonaSeedPlan(DEMO_SEED_RUN_ID).households);
    const findHouseholds = database.prepare('SELECT id FROM households WHERE name = ?');
    const householdRows = expectedHouseholds.map(
      ({ name }) => findHouseholds.all(name) as Array<{ id: string }>
    );
    if (householdRows.every((rows) => rows.length === 0)) return 'empty';
    if (householdRows.some((rows) => rows.length !== 1)) return 'incomplete';

    const findConfigs = database.prepare(
      `SELECT id FROM ai_configs
        WHERE household_id = ? AND name = ? AND provider = ? AND base_url = ? AND is_active = 1`
    );
    const findAssignments = database.prepare(
      `SELECT function_key, config_id FROM ai_function_providers WHERE household_id = ?`
    );

    if (JSON.stringify(DEMO_AI_FUNCTION_KEYS) !== JSON.stringify(AI_FUNCTION_KEYS)) {
      return 'incomplete';
    }
    for (const householdRowsForName of householdRows) {
      const householdId = householdRowsForName[0].id;
      const configs = findConfigs.all(
        householdId,
        DEMO_AI_CONFIG_NAME,
        'openai',
        baseUrl
      ) as Array<{ id: string }>;
      if (configs.length !== 1) return 'incomplete';

      const assignments = findAssignments.all(householdId) as Array<{
        function_key: string;
        config_id: string | null;
      }>;
      const assignmentsByFunction = new Map(
        assignments.map((assignment) => [assignment.function_key, assignment.config_id])
      );
      const configId = configs[0].id;
      if (
        AI_FUNCTION_KEYS.some((functionKey) => assignmentsByFunction.get(functionKey) !== configId)
      ) {
        return 'incomplete';
      }
    }
    return 'complete';
  } finally {
    database.close();
  }
}

function demoWebApiTokenMetadataPath(projectRoot: string): string {
  return resolveDemoDatabasePath(projectRoot) + '.webapi-token.json';
}

function parseDemoWebApiTokenMetadata(value: unknown): DemoWebApiTokenMetadata {
  if (
    typeof value !== 'object' ||
    value === null ||
    Array.isArray(value) ||
    !('version' in value) ||
    value.version !== DEMO_WEBAPI_TOKEN_METADATA_VERSION ||
    !('tokenId' in value) ||
    typeof value.tokenId !== 'string' ||
    !DEMO_WEBAPI_TOKEN_ID_PATTERN.test(value.tokenId) ||
    !('tokenName' in value) ||
    value.tokenName !== DEMO_WEBAPI_TOKEN_NAME
  ) {
    throw new Error('The demo WebAPI token metadata is invalid.');
  }
  return {
    version: DEMO_WEBAPI_TOKEN_METADATA_VERSION,
    tokenId: value.tokenId,
    tokenName: DEMO_WEBAPI_TOKEN_NAME
  };
}

export function getDemoWebApiTokenMetadata({
  projectRoot = process.cwd()
}: {
  projectRoot?: string;
} = {}): DemoWebApiTokenMetadata | null {
  const path = demoWebApiTokenMetadataPath(projectRoot);
  if (!assertRegularArtifact(path)) return null;
  try {
    return parseDemoWebApiTokenMetadata(JSON.parse(readFileSync(path, 'utf8')));
  } catch {
    throw new Error('The demo WebAPI token metadata is invalid.');
  }
}

export function writeDemoWebApiTokenMetadata({
  projectRoot = process.cwd(),
  tokenId,
  tokenName
}: {
  projectRoot?: string;
  tokenId: string;
  tokenName: string;
}): void {
  const metadata = parseDemoWebApiTokenMetadata({
    version: DEMO_WEBAPI_TOKEN_METADATA_VERSION,
    tokenId,
    tokenName
  });
  const release = acquireDemoDatabaseLock({ projectRoot });
  const path = demoWebApiTokenMetadataPath(projectRoot);
  const temporaryPath = `${path}.${randomUUID()}.tmp`;
  let descriptor: number | undefined;
  try {
    assertRegularArtifact(path);
    descriptor = openSync(temporaryPath, 'wx', 0o600);
    writeSync(descriptor, JSON.stringify(metadata) + '\n');
    closeSync(descriptor);
    descriptor = undefined;
    renameSync(temporaryPath, path);
  } finally {
    if (descriptor !== undefined) closeSync(descriptor);
    if (existsSync(temporaryPath)) unlinkSync(temporaryPath);
    release();
  }
}

export function writeDemoSeedMarker({
  projectRoot = process.cwd()
}: {
  projectRoot?: string;
} = {}): void {
  const release = acquireDemoDatabaseLock({ projectRoot });
  const databasePath = resolveDemoDatabasePath(projectRoot);
  const markerPath = databasePath + '.seeded';
  let descriptor: number | undefined;
  try {
    if (!assertRegularArtifact(databasePath)) {
      throw new Error('The demo database is missing after the seed run.');
    }
    if (assertRegularArtifact(markerPath)) {
      throw new Error('The demo seed marker already exists; refusing to overwrite it.');
    }

    const database = new Database(databasePath, { readonly: true, fileMustExist: true });
    try {
      if (!hasExpectedPersonas(database)) {
        throw new Error('The seed run did not persist all 10 synthetic persona accounts.');
      }
    } finally {
      database.close();
    }

    descriptor = openSync(markerPath, 'wx', 0o600);
    writeSync(descriptor, DEMO_SEED_MARKER_CONTENT);
  } finally {
    if (descriptor !== undefined) closeSync(descriptor);
    release();
  }
}

export function getDemoPlanSeedDate({
  projectRoot = process.cwd()
}: {
  projectRoot?: string;
} = {}): string | null {
  const databasePath = resolveDemoDatabasePath(projectRoot);
  const markerPath = databasePath + '.planning-seeded';
  if (!assertRegularArtifact(markerPath)) return null;
  if (!assertRegularArtifact(databasePath)) {
    throw new Error('The demo planning marker exists without its database.');
  }

  let marker: unknown;
  try {
    marker = JSON.parse(readFileSync(markerPath, 'utf8'));
  } catch {
    throw new Error('The demo planning seed marker is invalid.');
  }
  if (
    !marker ||
    typeof marker !== 'object' ||
    Array.isArray(marker) ||
    !('version' in marker) ||
    marker.version !== 1 ||
    !('runId' in marker) ||
    marker.runId !== DEMO_SEED_RUN_ID ||
    !('anchorDate' in marker) ||
    typeof marker.anchorDate !== 'string' ||
    !isValidDemoPlanDate(marker.anchorDate) ||
    !('slotCount' in marker) ||
    marker.slotCount !== DEMO_PLAN_SEED_SLOT_COUNT
  ) {
    throw new Error('The demo planning seed marker does not match the expected fixture.');
  }
  return marker.anchorDate;
}

export function writeDemoPlanSeedMarker({
  anchorDate,
  projectRoot = process.cwd()
}: {
  anchorDate: string;
  projectRoot?: string;
}): void {
  if (!isValidDemoPlanDate(anchorDate)) {
    throw new Error('The demo planning seed anchor date is invalid.');
  }

  const release = acquireDemoDatabaseLock({ projectRoot });
  const databasePath = resolveDemoDatabasePath(projectRoot);
  const markerPath = databasePath + '.planning-seeded';
  let descriptor: number | undefined;
  try {
    if (getDemoSeedState({ projectRoot }) !== 'seeded') {
      throw new Error('The demo planning seed requires the completed persona seed.');
    }
    const previousDate = getDemoPlanSeedDate({ projectRoot });
    if (previousDate === anchorDate) return;

    const markerExists = assertRegularArtifact(markerPath);
    const content =
      JSON.stringify({
        version: 1,
        runId: DEMO_SEED_RUN_ID,
        anchorDate,
        slotCount: DEMO_PLAN_SEED_SLOT_COUNT
      }) + '\n';
    descriptor = openSync(markerPath, markerExists ? 'w' : 'wx', 0o600);
    writeSync(descriptor, content);
  } finally {
    if (descriptor !== undefined) closeSync(descriptor);
    release();
  }
}
