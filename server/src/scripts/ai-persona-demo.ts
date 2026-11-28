import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { resolveDemoDatabasePath, resetDemoDatabase } from '../config/demo-mode.js';
import {
  getDemoAiProviderSeedState,
  getDemoPlanSeedDate,
  getDemoSeedState,
  getDemoWebApiTokenMetadata,
  writeDemoPlanSeedMarker,
  writeDemoWebApiTokenMetadata,
  writeDemoSeedMarker
} from '../config/demo-seed.js';
import {
  createDemoWebApiProviderToken,
  resolveDemoWebApiBaseUrl,
  validateDemoWebApiReadiness
} from '../../../scripts/demo-webapi-provider.mjs';
import { demoTodayInMadrid } from '../../../scripts/demo-meal-plan-seed.mjs';

const PROJECT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const SEED_SPEC = 'tests/e2e/ai-persona-seeds.spec.ts';
const PLAN_SEED_SPEC = 'tests/e2e/demo-meal-plan-seeds.spec.ts';

function minimalProcessEnvironment(overrides: Record<string, string> = {}): NodeJS.ProcessEnv {
  const allowed = [
    'PATH',
    'Path',
    'SystemRoot',
    'WINDIR',
    'TEMP',
    'TMP',
    'USERPROFILE',
    'HOME',
    'APPDATA',
    'LOCALAPPDATA',
    'PLAYWRIGHT_BROWSERS_PATH',
    'E2E_CHROME_BIN',
    'HOGARIA_AI_REAL_SMOKE_WEB_API_ORIGIN'
  ];
  const environment: NodeJS.ProcessEnv = {};
  for (const key of allowed) {
    const value = process.env[key];
    if (value !== undefined) environment[key] = value;
  }
  return { ...environment, ...overrides };
}

export function runOwnedNodeScript(
  script: string,
  args: string[],
  env: NodeJS.ProcessEnv,
  { gracefulShutdown = false }: { gracefulShutdown?: boolean } = {}
): Promise<void> {
  return new Promise((resolveRun, rejectRun) => {
    const child = spawn(process.execPath, [script, ...args], {
      cwd: PROJECT_ROOT,
      env,
      stdio: gracefulShutdown ? ['inherit', 'inherit', 'inherit', 'ipc'] : 'inherit',
      windowsHide: true
    });
    let stopRequested = false;
    const stopChild = () => {
      stopRequested = true;
      if (child.exitCode !== null || child.signalCode !== null) return;
      if (gracefulShutdown && child.connected) {
        child.send({ type: 'shutdown' }, (error) => {
          if (error && child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
        });
      } else {
        child.kill('SIGINT');
      }
    };
    const removeSignalHandlers = () => {
      process.removeListener('SIGINT', stopChild);
      process.removeListener('SIGTERM', stopChild);
    };
    process.once('SIGINT', stopChild);
    process.once('SIGTERM', stopChild);
    child.once('error', (error) => {
      removeSignalHandlers();
      rejectRun(error);
    });
    child.once('exit', (code, signal) => {
      removeSignalHandlers();
      if (code === 0 || (stopRequested && (signal === 'SIGINT' || signal === 'SIGTERM'))) {
        resolveRun();
      } else rejectRun(new Error(`${script} exited with ${code ?? signal ?? 'unknown error'}.`));
    });
  });
}

function demoEnvironment(
  extra: Record<string, string> = {},
  projectRoot = PROJECT_ROOT
): NodeJS.ProcessEnv {
  return minimalProcessEnvironment({
    HOGARIA_DEMO_MODE: '1',
    HOGARIA_DEMO_RUN: '1',
    DATABASE_PATH: resolveDemoDatabasePath(projectRoot),
    JWT_SECRET: randomBytes(32).toString('base64url'),
    ...extra
  });
}

type DemoSeedStateReader = () => ReturnType<typeof getDemoSeedState>;
type DemoMarkerWriter = () => void;
type DemoPlanSeedDateReader = () => string | null;
type DemoPlanMarkerWriter = (anchorDate: string) => void;
type DemoScriptRunner = typeof runOwnedNodeScript;

interface DemoCommandDependencies {
  resetDatabase: () => void;
  seedDatabase: () => Promise<void>;
  runScript: DemoScriptRunner;
  projectRoot: string;
}

interface SeedDependencies {
  projectRoot: string;
  getSeedState: DemoSeedStateReader;
  writeSeedMarker: DemoMarkerWriter;
  getPlanSeedDate: DemoPlanSeedDateReader;
  writePlanSeedMarker: DemoPlanMarkerWriter;
  getPlanAnchorDate: () => string;
  getAiProviderSeedState: () => ReturnType<typeof getDemoAiProviderSeedState>;
  validateAiProvider: () => Promise<unknown>;
  createAiProvider: () => Promise<{ token: string; model: string; baseUrl: string }>;
  resetDatabase: () => void;
  runScript: DemoScriptRunner;
}

async function seedDemoDatabase({
  projectRoot,
  getSeedState,
  writeSeedMarker,
  getPlanSeedDate,
  writePlanSeedMarker,
  getPlanAnchorDate,
  getAiProviderSeedState,
  validateAiProvider,
  createAiProvider,
  resetDatabase,
  runScript
}: SeedDependencies): Promise<void> {
  const initialState = getSeedState();
  if (getAiProviderSeedState() !== 'complete') await validateAiProvider();
  let seedAttempted = false;
  try {
    if (initialState !== 'seeded') {
      seedAttempted = true;
      await runScript(
        resolve(PROJECT_ROOT, 'scripts/run-isolated-playwright.mjs'),
        [SEED_SPEC],
        demoEnvironment(
          {
            HOGARIA_DEMO_SEED: 'demo',
            HOGARIA_AI_SEED_GENERATION: '1',
            HOGARIA_AI_SEED_CLEANUP_ON_FAILURE: '1'
          },
          projectRoot
        )
      );
      try {
        writeSeedMarker();
      } catch (error) {
        if (getSeedState() !== 'seeded') throw error;
      }
      console.log('[demo] 10 perfiles sintéticos guardados por la API en la SQLite demo.');
    }

    const anchorDate = getPlanAnchorDate();
    if (getPlanSeedDate() !== anchorDate) {
      seedAttempted = true;
      await runScript(
        resolve(PROJECT_ROOT, 'scripts/run-isolated-playwright.mjs'),
        [PLAN_SEED_SPEC],
        demoEnvironment(
          { HOGARIA_DEMO_PLAN_SEED: '1', HOGARIA_DEMO_PLAN_ANCHOR: anchorDate },
          projectRoot
        )
      );
      writePlanSeedMarker(anchorDate);
      console.log(`[demo] planificación de 21 días con recetas sembrada desde ${anchorDate}.`);
    } else if (initialState === 'seeded') {
      console.log('[demo] perfiles y planificación sintéticos ya presentes para hoy; sin cambios.');
    }

    if (getAiProviderSeedState() !== 'complete') {
      const provider = await createAiProvider();
      await runScript(
        resolve(PROJECT_ROOT, 'scripts/run-isolated-playwright.mjs'),
        ['tests/e2e/demo-ai-provider-seeds.spec.ts'],
        demoEnvironment(
          {
            HOGARIA_DEMO_AI_PROVIDER_SEED: '1',
            HOGARIA_DEMO_WEBAPI_TOKEN: provider.token,
            HOGARIA_DEMO_WEBAPI_MODEL: provider.model,
            HOGARIA_DEMO_WEBAPI_BASE_URL: provider.baseUrl
          },
          projectRoot
        )
      );
      if (getAiProviderSeedState() !== 'complete') {
        throw new Error('The four demo households did not retain their local WebAPI settings.');
      }
      console.log(
        '[demo] WebAPI local configurada en los cuatro hogares; sin generar contenido IA.'
      );
    }
  } catch (error) {
    if (seedAttempted) {
      try {
        getSeedState();
      } catch {
        try {
          resetDatabase();
          console.error('[demo] seed incompleto eliminado; puedes volver a ejecutar demo:seed.');
        } catch {
          console.error(
            '[demo] seed incompleto; ejecuta demo:db:reset cuando la demo esté parada.'
          );
        }
      }
    }
    throw error;
  }
}

async function regenerateDemo(dependencies: DemoCommandDependencies): Promise<void> {
  dependencies.resetDatabase();
  await dependencies.seedDatabase();
  await dependencies.runScript(
    resolve(PROJECT_ROOT, 'scripts/run-ai-real-smoke.mjs'),
    [],
    demoEnvironment({ HOGARIA_AI_REAL_SMOKE: '1' }, dependencies.projectRoot)
  );
}

async function startDemoApp(dependencies: DemoCommandDependencies): Promise<void> {
  await dependencies.seedDatabase();
  await dependencies.runScript(
    resolve(PROJECT_ROOT, 'scripts/run-ai-persona-demo-app.mjs'),
    [],
    demoEnvironment({}, dependencies.projectRoot),
    { gracefulShutdown: true }
  );
}

export async function runDemoCommand(
  command: string | undefined,
  overrides: Partial<DemoCommandDependencies & SeedDependencies> = {}
): Promise<void> {
  const projectRoot = overrides.projectRoot ?? PROJECT_ROOT;
  const resetDatabase = overrides.resetDatabase ?? (() => resetDemoDatabase({ projectRoot }));
  const getSeedState = overrides.getSeedState ?? (() => getDemoSeedState({ projectRoot }));
  const writeSeedMarker = overrides.writeSeedMarker ?? (() => writeDemoSeedMarker({ projectRoot }));
  const getPlanSeedDate = overrides.getPlanSeedDate ?? (() => getDemoPlanSeedDate({ projectRoot }));
  const writePlanSeedMarker =
    overrides.writePlanSeedMarker ??
    ((anchorDate: string) => writeDemoPlanSeedMarker({ projectRoot, anchorDate }));
  const getPlanAnchorDate = overrides.getPlanAnchorDate ?? (() => demoTodayInMadrid());
  const getAiProviderSeedState =
    overrides.getAiProviderSeedState ??
    (() =>
      getDemoAiProviderSeedState({
        projectRoot,
        baseUrl: resolveDemoWebApiBaseUrl(process.env)
      }));
  const validateAiProvider =
    overrides.validateAiProvider ?? (() => validateDemoWebApiReadiness({ env: process.env }));
  const createAiProvider =
    overrides.createAiProvider ??
    (() =>
      createDemoWebApiProviderToken({
        env: process.env,
        previousTokenId: getDemoWebApiTokenMetadata({ projectRoot })?.tokenId,
        metadata: {
          write: (tokenId: string, tokenName: string) =>
            writeDemoWebApiTokenMetadata({ projectRoot, tokenId, tokenName })
        }
      }));
  const runScript = overrides.runScript ?? runOwnedNodeScript;
  const seedDatabase =
    overrides.seedDatabase ??
    (() =>
      seedDemoDatabase({
        projectRoot,
        getSeedState,
        writeSeedMarker,
        getPlanSeedDate,
        writePlanSeedMarker,
        getPlanAnchorDate,
        getAiProviderSeedState,
        validateAiProvider,
        createAiProvider,
        resetDatabase,
        runScript
      }));
  const dependencies = { projectRoot, resetDatabase, seedDatabase, runScript };

  switch (command) {
    case 'reset':
      resetDatabase();
      console.log('[demo] SQLite demo restablecida.');
      return;
    case 'seed':
      await seedDatabase();
      return;
    case 'regenerate':
      await regenerateDemo(dependencies);
      return;
    case 'app':
      await startDemoApp(dependencies);
      return;
    default:
      throw new Error('Uso: ai-persona-demo.ts <reset|seed|regenerate|app>.');
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runDemoCommand(process.argv[2]).catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : 'Demo command failed.');
    process.exitCode = 1;
  });
}
