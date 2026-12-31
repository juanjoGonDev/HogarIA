import type Database from 'better-sqlite3';
import {
  activeAiConfigForFunctionInScope,
  supportsImageOutput,
  type AiConfigRow
} from './ai-client.js';
import {
  generatedPhotoUrl,
  generatePhoto,
  mayGenerate,
  photoSubject,
  readGeneratedPhoto,
  readStepSubjects,
  stepSubjects,
  unreadSteps,
  type PhotoPayer,
  type PhotoSubject
} from './generated-photos.js';
import { readActiveHouseholdId } from './household-context.js';
import { productNamer } from './product-catalog.js';
import { resumeProductImageSearches } from './product-image-search.js';

type SqlDb = Database.Database;

const INTERVAL_MS = 5 * 60 * 1000;
const PAUSE_AFTER_FAILURE_MS = 30 * 60 * 1000;

interface ProductRow {
  id: string;
  name: string;
  user_id: string;
  household_id: string | null;
}

type Work = { payer: PhotoPayer; run: () => Promise<unknown> };

export function productPhotoSubject(
  db: SqlDb,
  product: Pick<ProductRow, 'name' | 'user_id'>
): PhotoSubject | null {
  return photoSubject('product', productNamer(db, product.user_id)(product.name, null));
}

export async function payerFor(
  db: SqlDb,
  userId: string,
  householdId: string | null,
  area: 'shopping_pantry' | 'recipes'
): Promise<PhotoPayer | null> {
  const config = activeAiConfigForFunctionInScope(db, userId, householdId, area);
  return config && (await supportsImageOutput(config)) ? { config, userId, householdId } : null;
}

/** The recipe book belongs to nobody, so any home whose AI draws can illustrate it. */
async function payerForSharedRecipes(db: SqlDb): Promise<PhotoPayer | null> {
  const configs = db
    .prepare('SELECT * FROM ai_configs WHERE is_active = 1 ORDER BY created_at, id')
    .all() as AiConfigRow[];
  for (const config of configs) {
    if (config.user_id && (await supportsImageOutput(config))) {
      return { config, userId: config.user_id, householdId: config.household_id ?? null };
    }
  }
  return null;
}

function setMissingProductPhoto(db: SqlDb, productId: string, photoId: string): void {
  db.prepare(
    `UPDATE ingredients SET image = ?, updated_at = CURRENT_TIMESTAMP
      WHERE id = ? AND COALESCE(image, '') = ''`
  ).run(generatedPhotoUrl(photoId), productId);
}

/** Products that match a photo of the library take it at once; the first one without it is work. */
async function nextProduct(db: SqlDb): Promise<Work | null> {
  const products = db
    .prepare(
      `SELECT id, name, user_id, household_id FROM ingredients
        WHERE COALESCE(image, '') = '' ORDER BY created_at DESC, id`
    )
    .all() as ProductRow[];
  let work: Work | null = null;
  for (const product of products) {
    const subject = productPhotoSubject(db, product);
    if (!subject) continue;
    const { photoId } = readGeneratedPhoto(db, subject.key);
    if (photoId) {
      setMissingProductPhoto(db, product.id, photoId);
      continue;
    }
    if (work || !mayGenerate(db, subject.key)) continue;
    const payer = await payerFor(db, product.user_id, product.household_id, 'shopping_pantry');
    if (!payer) continue;
    work = {
      payer,
      run: async () => {
        const created = await generatePhoto(db, subject, payer);
        if (created) setMissingProductPhoto(db, product.id, created);
      }
    };
  }
  return work;
}

async function nextRecipe(db: SqlDb): Promise<Work | null> {
  const recipes = db
    .prepare('SELECT name, image, steps, author_id FROM recipes ORDER BY created_at DESC, id')
    .all() as { name: string; image: string | null; steps: string; author_id: string | null }[];
  for (const recipe of recipes) {
    const steps: unknown = JSON.parse(recipe.steps || '[]');
    const unread = unreadSteps(db, steps);
    const cover = recipe.image ? null : photoSubject('dish', recipe.name);
    const subject = [cover, ...stepSubjects(db, steps)].find(
      (candidate) => candidate && mayGenerate(db, candidate.key)
    );
    if (!subject && unread.length === 0) continue;
    const payer = recipe.author_id
      ? await payerFor(
          db,
          recipe.author_id,
          readActiveHouseholdId(db, recipe.author_id) ?? null,
          'recipes'
        )
      : await payerForSharedRecipes(db);
    if (!payer) continue;
    return {
      payer,
      run: () => (subject ? generatePhoto(db, subject, payer) : readStepSubjects(db, unread, payer))
    };
  }
  return null;
}

function laneIsBusy(db: SqlDb, configId: string): boolean {
  return Boolean(
    db
      .prepare(
        "SELECT 1 FROM ai_jobs WHERE config_id = ? AND status IN ('queued', 'running') LIMIT 1"
      )
      .get(configId)
  );
}

export interface PhotoIllustrator {
  /** Does at most one piece of work; false when there was nothing to do or it was not the moment. */
  tick(now?: number): Promise<boolean>;
}

export function createPhotoIllustrator(db: SqlDb): PhotoIllustrator {
  let working = false;
  let pausedUntil = 0;
  let recipesFirst = false;

  return {
    async tick(now = Date.now()) {
      if (working) return false;
      working = true;
      try {
        resumeProductImageSearches(db, true);
        if (now < pausedUntil) return false;
        const sources = recipesFirst ? [nextRecipe, nextProduct] : [nextProduct, nextRecipe];
        recipesFirst = !recipesFirst;
        const work = (await sources[0](db)) ?? (await sources[1](db));
        if (!work || laneIsBusy(db, work.payer.config.id)) return false;
        await work.run();
        return true;
      } catch (error) {
        pausedUntil = now + PAUSE_AFTER_FAILURE_MS;
        console.warn('[Photos] Could not create a photo', {
          code: (error as { code?: string })?.code ?? 'UNKNOWN',
          pausedMinutes: PAUSE_AFTER_FAILURE_MS / 60_000
        });
        return false;
      } finally {
        working = false;
      }
    }
  };
}

export function startPhotoIllustrator(db: SqlDb): () => void {
  const illustrator = createPhotoIllustrator(db);
  const timer = setInterval(() => void illustrator.tick(), INTERVAL_MS);
  timer.unref();
  return () => clearInterval(timer);
}
