import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Hono } from 'hono';
import jwt from 'jsonwebtoken';
import { linkPastPhotos } from './ai-job-details.js';

process.env.DATABASE_PATH = ':memory:';
process.env.NODE_ENV = 'test';

type Sql = import('better-sqlite3').Database;
type Review = Record<string, unknown>;

const userId = 'photo-user';
const homeId = 'photo-home';
const configId = 'photo-config';
const WEBP = Buffer.concat([
  Buffer.from('RIFF'),
  Buffer.alloc(4),
  Buffer.from('WEBPVP8 '),
  Buffer.alloc(32, 1)
]).toString('base64');
const GOOD_REVIEW: Review = {
  showsSubject: true,
  photorealistic: true,
  hasTextOrLogos: false,
  hasDefects: false,
  quality: 9,
  problem: ''
};

let app: Hono;
let db: Sql;
let closeDatabase: () => void;
let stopWorker: () => void;
let library: typeof import('./generated-photos.js');
let illustration: typeof import('./photo-illustrator.js');
let token = '';
let outputs: string[] = ['text', 'image'];
let modelName = '';
let modelNumber = 0;
let reviews: Review[] = [];
let imageResult: unknown = WEBP;
let providerStatus = 200;
let interruptions = 0;
let interruptionCode = '';
let stepAnswers: Record<string, string> = {};
let imagePrompts: string[] = [];
let textRequests: { name: string; body: any }[] = [];
let holdImage: Promise<void> | null = null;

const provider = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
  const url = String(input);
  if (url.endsWith('/models')) {
    return Response.json({ data: [{ id: modelName, modalities: { output: outputs } }] });
  }
  const body = JSON.parse(String(init?.body));
  if (interruptions > 0) {
    interruptions -= 1;
    return Response.json({
      id: 'resp_failed',
      status: 'failed',
      error: { type: 'server_error', code: interruptionCode }
    });
  }
  if (providerStatus !== 200) return Response.json({ error: {} }, { status: providerStatus });
  if (body.tools) {
    imagePrompts.push(body.input[0].content[0].text);
    await holdImage;
    return Response.json({
      id: 'resp_image',
      status: 'completed',
      output: [{ type: 'image_generation_call', status: 'completed', result: imageResult }]
    });
  }
  const name = body.text.format.name as string;
  textRequests.push({ name, body });
  const answer =
    name === 'photo_review'
      ? (reviews.shift() ?? GOOD_REVIEW)
      : {
          steps: JSON.parse(body.input[0].content[0].text).steps.map(
            ({ index, instruction }: { index: number; instruction: string }) => ({
              index,
              subject: stepAnswers[instruction] ?? ''
            })
          )
        };
  return Response.json({
    id: 'resp_text',
    status: 'completed',
    output: [{ content: [{ type: 'output_text', text: JSON.stringify(answer) }] }]
  });
});

function addProduct(id: string, name: string, image: string | null = null): void {
  db.prepare(
    `INSERT INTO ingredients (id, user_id, household_id, name, category, quantity, unit, image)
     VALUES (?, ?, ?, ?, 'other', 1, 'unit', ?)`
  ).run(id, userId, homeId, name, image);
}

function addRecipe(id: string, name: string, instructions: string[], image: string | null = null) {
  db.prepare(
    `INSERT INTO recipes (id, name, image, steps, author, author_id, total_time, ingredients)
     VALUES (?, ?, ?, ?, 'user', ?, 10, '[]')`
  ).run(
    id,
    name,
    image,
    JSON.stringify({
      basic: instructions.map((instruction, index) => ({ stepNumber: index + 1, instruction }))
    }),
    userId
  );
}

const imageOf = (id: string) =>
  db.prepare('SELECT image FROM ingredients WHERE id = ?').pluck().get(id) as string | null;

const statusOf = (key: string) =>
  db.prepare('SELECT status FROM generated_photos WHERE key = ?').pluck().get(key);

function request(method: string, path: string, body?: unknown) {
  return app.request(path, {
    method,
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
}

const json = async (response: Response | Promise<Response>): Promise<any> =>
  (await response).json();

beforeAll(async () => {
  vi.stubGlobal('fetch', provider);
  const database = await import('../config/database.js');
  await database.initializeDatabase();
  db = database.getDatabase();
  closeDatabase = database.closeDatabase;
  ({ stopWorker } = await import('./ticket-queue.js'));
  library = await import('./generated-photos.js');
  illustration = await import('./photo-illustrator.js');
  const { generatedPhotoRoutes } = await import('../routes/generated-photos.routes.js');
  const { createPantryProductImageRoutes } =
    await import('../routes/pantry-product-images.routes.js');
  const { recipeRoutes } = await import('../routes/recipes.routes.js');
  const { config } = await import('../config/app.config.js');
  app = new Hono();
  app.route('/api/generated-photos', generatedPhotoRoutes);
  app.route('/api/pantry', createPantryProductImageRoutes());
  app.route('/api/recipes', recipeRoutes);
  token = jwt.sign({ sub: userId, email: 'photo@test.local' }, config.auth.jwtSecret, {
    expiresIn: '1h'
  });
});

afterAll(() => {
  stopWorker?.();
  closeDatabase?.();
  vi.unstubAllGlobals();
});

beforeEach(() => {
  stopWorker();
  provider.mockClear();
  outputs = ['text', 'image'];
  reviews = [];
  imageResult = WEBP;
  providerStatus = 200;
  interruptions = 0;
  interruptionCode = '';
  stepAnswers = {};
  imagePrompts = [];
  textRequests = [];
  holdImage = null;
  modelNumber += 1;
  modelName = `gpt-photo-${modelNumber}`;
  db.exec(
    `DELETE FROM generated_photos; DELETE FROM generated_photo_steps; DELETE FROM recipe_image_assets;
     DELETE FROM ai_jobs; DELETE FROM product_image_searches; DELETE FROM ingredients;
     DELETE FROM recipes; DELETE FROM ai_function_providers; DELETE FROM ai_configs;
     DELETE FROM household_members; UPDATE users SET household_id = NULL; DELETE FROM households; DELETE FROM users;`
  );
  db.prepare(
    "INSERT INTO users (id, email, password_hash, name) VALUES (?, 'photo@test.local', 'x', 'Prueba')"
  ).run(userId);
  db.prepare('INSERT INTO households (id, name, invite_code) VALUES (?, ?, ?)').run(
    homeId,
    'Casa de prueba',
    'FOTOS1'
  );
  db.prepare(
    `INSERT INTO household_members (id, household_id, user_id, role, permissions, is_active)
     VALUES ('photo-membership', ?, ?, 'admin', '{}', 1)`
  ).run(homeId, userId);
  db.prepare('UPDATE users SET household_id = ? WHERE id = ?').run(homeId, userId);
  db.prepare(
    `INSERT INTO ai_configs (id, user_id, household_id, name, provider, base_url, api_key, model, is_active, concurrency)
     VALUES (?, ?, ?, 'Prueba', 'custom', 'http://127.0.0.1:9/v1', 'test-key', ?, 1, 1)`
  ).run(configId, userId, homeId, modelName);
});

function jobDetails() {
  return db
    .prepare(`SELECT d.* FROM ai_job_details d JOIN ai_jobs j ON j.id = d.job_id ORDER BY j.rowid`)
    .all() as { photo_id: string; reviews_photo: number; request_json: string; answer: string }[];
}

function retryInHours(key: string): number {
  const retryAt = db
    .prepare('SELECT retry_at FROM generated_photos WHERE key = ?')
    .pluck()
    .get(key) as number;
  return Math.round((retryAt - Date.now()) / 3_600_000);
}

describe('automatic photos', () => {
  it('creates a reviewed product photo once and reuses it for the same product', async () => {
    addProduct('milk-1', 'Leche entera 1L');
    addProduct('milk-2', 'Leche entera 6x1L');
    addProduct('chosen', 'Leche entera', '/api/uploads/mine.webp');
    const illustrator = illustration.createPhotoIllustrator(db);

    expect(await illustrator.tick()).toBe(true);
    expect(await illustrator.tick()).toBe(false);

    expect(imageOf('milk-1')).toMatch(/^\/api\/recipe-images\/[a-f0-9]{24}$/);
    expect(imageOf('milk-2')).toBe(imageOf('milk-1'));
    expect(imageOf('chosen')).toBe('/api/uploads/mine.webp');
    expect(imagePrompts).toHaveLength(1);
    expect(imagePrompts[0]).toContain('"Leche entera"');
    expect(imagePrompts[0]).toContain('No text');
    expect(textRequests.map(({ name }) => name)).toEqual(['photo_review']);
    expect(JSON.stringify(textRequests[0].body.input)).toContain('data:image/webp;base64,');
    expect(db.prepare("SELECT COUNT(*) FROM ai_jobs WHERE status = 'done'").pluck().get()).toBe(2);
    expect(library.photoSubject('product', 'Huevos camperos L 12 ud')?.key).toBe(
      library.photoSubject('product', 'Huevos camperos M')?.key
    );
    const sent = JSON.stringify([imagePrompts, textRequests]);
    expect(sent).not.toContain('Casa de prueba');
    expect(sent).not.toContain('photo@test.local');
  });

  it('tells the next attempt what was wrong and uses nothing after five rejections', async () => {
    addProduct('soap', 'Jabón de manos');
    reviews = [
      { ...GOOD_REVIEW, hasTextOrLogos: true, problem: 'There is a logo.' },
      ...Array.from({ length: 4 }, () => ({ ...GOOD_REVIEW, quality: 5, problem: 'Blurry.' }))
    ];
    const illustrator = illustration.createPhotoIllustrator(db);

    await illustrator.tick();

    expect(imagePrompts).toHaveLength(5);
    expect(imagePrompts[1]).toContain('There is a logo.');
    expect(retryInHours('product:jabon manos')).toBe(24);
    expect(imageOf('soap')).toBeNull();
    expect(statusOf('product:jabon manos')).toBe('failed');
    expect(await illustrator.tick()).toBe(false);
    expect(imagePrompts).toHaveLength(5);
    const details = jobDetails();
    expect(details).toHaveLength(10);
    expect(new Set(details.map(({ photo_id }) => photo_id)).size).toBe(5);
    expect(details[1]).toMatchObject({ reviews_photo: 1, photo_id: details[0].photo_id });
    expect(details[1].answer).toContain('There is a logo.');
  });

  it('keeps what was asked and the photo, but never the picture sent for review', async () => {
    addProduct('milk', 'Leche entera');
    await illustration.createPhotoIllustrator(db).tick();
    const [drawing, review] = jobDetails();
    expect(imageOf('milk')).toBe(`/api/recipe-images/${drawing.photo_id}`);
    expect(JSON.parse(drawing.request_json)).toEqual([
      { role: 'user', text: imagePrompts[0], files: [] }
    ]);
    expect(JSON.parse(review.request_json)[1].files).toEqual(['webp']);
    expect(review.request_json).not.toContain('base64');
    expect(JSON.parse(review.answer)).toEqual(GOOD_REVIEW);
    expect(JSON.stringify([drawing, review])).not.toContain('test-key');
  });

  it('links the photos made before details were kept', async () => {
    addProduct('milk', 'Leche entera');
    await illustration.createPhotoIllustrator(db).tick();
    const before = jobDetails().map(({ photo_id, reviews_photo }) => ({ photo_id, reviews_photo }));
    db.exec('DELETE FROM ai_job_details; UPDATE ai_jobs SET subject = NULL');
    db.exec(`
      UPDATE ai_jobs SET created_at = '2026-12-01 10:00:00', finished_at = '2026-12-01 10:01:00';
      UPDATE recipe_image_assets SET created_at = '2026-12-01 10:02:00';
    `);
    const jobs = db.prepare('SELECT id FROM ai_jobs ORDER BY rowid').pluck().all() as string[];
    db.prepare(
      "UPDATE ai_jobs SET created_at = '2026-12-01 10:01:00', finished_at = '2026-12-01 10:02:00' WHERE id = ?"
    ).run(jobs[1]);
    linkPastPhotos(db);
    expect(
      jobDetails().map(({ photo_id, reviews_photo }) => ({ photo_id, reviews_photo }))
    ).toEqual(before);
    expect(db.prepare('SELECT DISTINCT subject FROM ai_jobs').pluck().all()).toEqual([
      'Leche entera'
    ]);
  });

  it('shares one step photo between recipes that do the same thing', async () => {
    addRecipe('omelette', 'Tortilla francesa', ['Bate 3 huevos con sal.', 'Sirve ya.']);
    addRecipe('cake', 'Bizcocho', ['Bate los huevos con el azúcar 5 min.']);
    stepAnswers = {
      'Bate 3 huevos con sal.': 'batir huevos',
      'Bate los huevos con el azúcar 5 min.': 'Batir huevos'
    };
    const illustrator = illustration.createPhotoIllustrator(db);
    for (let round = 0; round < 8; round += 1) await illustrator.tick();

    const omelette = (await json(request('GET', '/api/recipes/omelette'))).data;
    const cake = (await json(request('GET', '/api/recipes/cake'))).data;
    const eggs = omelette.instructionsByLevel.basic[0];
    expect(eggs.image).toMatch(/^\/api\/recipe-images\//);
    expect(cake.instructionsByLevel.basic[0].image).toBe(eggs.image);
    expect(eggs.imageAttribution).toMatchObject({
      altText: expect.stringMatching(/^batir huevos$/i),
      author: ''
    });
    expect(omelette.instructionsByLevel.basic[1].image).toBeUndefined();
    expect(omelette.image).toMatch(/^\/api\/recipe-images\//);
    expect(omelette.image).not.toBe(cake.image);
    expect(omelette.imageAttribution).toMatchObject({ altText: 'Tortilla francesa', author: '' });

    expect(imagePrompts).toHaveLength(3);
    expect(imagePrompts.join(' ')).not.toContain('Bate 3 huevos');
    const readings = textRequests.filter(({ name }) => name === 'step_photo_subjects');
    expect(readings).toHaveLength(2);
    expect(JSON.stringify(readings[1].body.input)).toMatch(/existingSubjects.{1,8}batir huevos/i);
    expect(
      db.prepare("SELECT steps FROM recipes WHERE id = 'omelette'").pluck().get()
    ).not.toContain('recipe-images');
  });

  it('illustrates the shared recipe book and leaves chosen photos alone', async () => {
    addRecipe('book', 'Gazpacho', ['Tritura todo.'], 'https://example.test/mine.jpg');
    db.prepare("UPDATE recipes SET author = 'catalog', author_id = NULL WHERE id = 'book'").run();
    stepAnswers = { 'Tritura todo.': 'triturar tomate' };
    const illustrator = illustration.createPhotoIllustrator(db);
    for (let round = 0; round < 4; round += 1) await illustrator.tick();

    const book = (await json(request('GET', '/api/recipes/book'))).data;
    expect(book.image).toBe('https://example.test/mine.jpg');
    expect(book.instructionsByLevel.basic[0].image).toMatch(/^\/api\/recipe-images\//);
    expect(imagePrompts).toHaveLength(1);
  });

  it('never asks a provider that does not announce images', async () => {
    outputs = ['text'];
    addProduct('rice', 'Arroz');
    addRecipe('paella', 'Paella', ['Sofríe el pollo.']);
    db.prepare("UPDATE recipes SET author_id = NULL WHERE id = 'paella'").run();

    expect(await illustration.createPhotoIllustrator(db).tick()).toBe(false);

    expect(provider.mock.calls.every(([url]) => String(url).endsWith('/models'))).toBe(true);
  });

  it('waits while other AI work is queued and pauses after a provider failure', async () => {
    addProduct('rice', 'Arroz');
    db.prepare(
      `INSERT INTO ai_jobs (id, user_id, household_id, config_id, kind, status)
       VALUES ('other', ?, ?, ?, 'weekly_plan', 'running')`
    ).run(userId, homeId, configId);
    const illustrator = illustration.createPhotoIllustrator(db);
    expect(await illustrator.tick()).toBe(false);
    expect(imagePrompts).toHaveLength(0);

    db.prepare("DELETE FROM ai_jobs WHERE id = 'other'").run();
    providerStatus = 400;
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const start = Date.now();
    expect(await illustrator.tick(start)).toBe(false);
    expect(warn).toHaveBeenCalledWith('[Photos] Could not create a photo', {
      code: 'PROVIDER',
      pausedMinutes: 30
    });
    providerStatus = 200;
    addProduct('beans', 'Judías');
    expect(await illustrator.tick(start + 60_000)).toBe(false);
    expect(await illustrator.tick(start + 31 * 60_000)).toBe(true);
    expect(imageOf('beans')).not.toBeNull();
    warn.mockRestore();
  });

  it('asks again up to five times when the provider is interrupted', async () => {
    addProduct('rice', 'Arroz');
    interruptions = 5;

    expect(await illustration.createPhotoIllustrator(db).tick()).toBe(true);

    expect(imageOf('rice')).toMatch(/recipe-images/);
    expect(imagePrompts).toHaveLength(1);
  });

  it('returns to the queue later when every retry fails', async () => {
    addProduct('rice', 'Arroz');
    interruptions = 6;
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    await illustration.createPhotoIllustrator(db).tick();

    expect(interruptions).toBe(0);
    expect(statusOf('product:arroz')).toBe('failed');
    expect(retryInHours('product:arroz')).toBe(1);
    db.prepare('UPDATE generated_photos SET retry_at = 0').run();
    expect(await illustration.createPhotoIllustrator(db).tick()).toBe(true);
    expect(imageOf('rice')).toMatch(/recipe-images/);
    warn.mockRestore();
  });

  it('waits instead of insisting when the provider reached its image limit', async () => {
    addProduct('rice', 'Arroz');
    interruptions = 6;
    interruptionCode = 'rate_limit_exceeded';
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    await illustration.createPhotoIllustrator(db).tick();

    expect(interruptions).toBe(5);
    expect(retryInHours('product:arroz')).toBe(1);
    expect(db.prepare('SELECT provider_error_code FROM ai_jobs').pluck().get()).toBe(
      'rate_limit_exceeded'
    );
    warn.mockRestore();
  });

  it.each([
    ['not an image', Buffer.from('<svg></svg>').toString('base64')],
    ['no image', undefined]
  ])('stores nothing when the provider returns %s', async (_label, result) => {
    imageResult = result;
    addProduct('rice', 'Arroz');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    await illustration.createPhotoIllustrator(db).tick();
    expect(imageOf('rice')).toBeNull();
    expect(statusOf('product:arroz')).toBe('failed');
    warn.mockRestore();
  });

  it('retries a photo that a restart left pending and the searches that did not fit', async () => {
    addProduct('rice', 'Arroz');
    db.prepare(
      `INSERT INTO generated_photos (key, kind, subject, status) VALUES ('product:arroz', 'product', 'Arroz', 'pending')`
    ).run();
    db.prepare(
      `INSERT INTO product_image_searches (ingredient_id, user_id, household_id, job_id, status, error_code)
       VALUES ('rice', ?, ?, 'lost', 'failed', 'QUEUE_CAPACITY')`
    ).run(userId, homeId);
    expect(library.readGeneratedPhoto(db, 'product:arroz').status).toBe('failed');

    await illustration.createPhotoIllustrator(db).tick();

    expect(imageOf('rice')).not.toBeNull();
    await vi.waitFor(() =>
      expect(db.prepare('SELECT status FROM product_image_searches').pluck().get()).toBe('complete')
    );
  });
});

describe('photos on request', () => {
  const query = '/api/generated-photos?kind=product&name=Pan%20de%20molde';

  it('creates one, reports its progress and saves it for the product', async () => {
    addProduct('bread', 'Pan de molde', '/api/uploads/old.webp');
    let release = () => undefined as void;
    holdImage = new Promise((resolve) => (release = resolve));
    expect((await json(request('GET', query))).data).toMatchObject({
      available: true,
      status: 'none',
      image: null
    });

    const body = { kind: 'product', name: 'Pan de molde' };
    const created = await request('POST', '/api/generated-photos', body);
    expect(created.status).toBe(202);
    expect((await json(created)).data.status).toBe('pending');
    expect((await request('POST', '/api/generated-photos', body)).status).toBe(202);
    release();
    await vi.waitFor(async () =>
      expect((await json(request('GET', query))).data.status).toBe('ready')
    );
    expect(imagePrompts).toHaveLength(1);
    const { image } = (await json(request('GET', query))).data;

    const again = await request('POST', '/api/generated-photos', body);
    expect(again.status).toBe(200);
    expect((await json(again)).data.image).toBe(image);
    const photoId = image.split('/').pop();
    const selected = await request('POST', '/api/pantry/ingredients/bread/image-search/select', {
      photoId
    });
    expect((await json(selected)).data.image).toBe(image);
    expect(imageOf('bread')).toBe(image);

    const another = await request('POST', '/api/generated-photos', { ...body, current: image });
    expect(another.status).toBe(202);
    await vi.waitFor(async () => {
      const { data } = await json(request('GET', query));
      expect(data.status).toBe('ready');
      expect(data.image).not.toBe(image);
    });
  });

  it('keeps a chosen cover and never saves the photos the library lends', async () => {
    addRecipe('soup', 'Sopa', ['Pica la cebolla.']);
    stepAnswers = { 'Pica la cebolla.': 'picar cebolla' };
    const illustrator = illustration.createPhotoIllustrator(db);
    for (let round = 0; round < 4; round += 1) await illustrator.tick();
    const shown = (await json(request('GET', '/api/recipes/soup'))).data;
    const { imageAttribution: _credit, ...step } = shown.instructionsByLevel.basic[0];
    expect(step.image).toMatch(/recipe-images/);
    const levels = { basic: [step], intermediate: [step], expert: [step] };
    const stored = () => db.prepare('SELECT image, steps FROM recipes').get() as any;

    const saved = await request('PATCH', '/api/recipes/soup', {
      image: shown.image,
      instructionsByLevel: levels
    });
    expect(saved.status).toBe(200);
    expect(stored().image).toBeNull();
    expect(stored().steps).not.toContain('recipe-images');
    expect((await json(saved)).data.instructionsByLevel.basic[0].image).toBe(step.image);

    const chosen = await request('PATCH', '/api/recipes/soup', {
      imagePhotoId: shown.image.split('/').pop()
    });
    expect((await json(chosen)).data.imageAttribution).toMatchObject({
      altText: 'Sopa',
      author: ''
    });
    expect(stored().image).toBe(shown.image);
  });

  it('survives an unreadable request and a provider that fails', async () => {
    const unreadable = await app.request('/api/generated-photos', {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: '{'
    });
    expect(unreadable.status).toBe(400);

    providerStatus = 400;
    const body = { kind: 'dish', name: 'Paella' };
    expect((await request('POST', '/api/generated-photos', body)).status).toBe(202);
    await vi.waitFor(() => expect(statusOf('dish:paella')).toBe('failed'));
    providerStatus = 200;
    expect((await request('POST', '/api/generated-photos', body)).status).toBe(202);
    await vi.waitFor(() => expect(statusOf('dish:paella')).toBe('ready'));
  });

  it('explains when it is not possible or not allowed', async () => {
    outputs = ['text'];
    const body = { kind: 'dish', name: 'Paella' };
    const unavailable = await request('POST', '/api/generated-photos', body);
    expect(unavailable.status).toBe(409);
    expect((await json(unavailable)).code).toBe('PHOTO_GENERATION_UNAVAILABLE');
    expect(
      (await json(request('GET', '/api/generated-photos?kind=dish&name=Paella'))).data
    ).toMatchObject({ available: false });
    expect((await request('POST', '/api/generated-photos', { kind: 'step' })).status).toBe(400);
    expect((await request('GET', '/api/generated-photos')).status).toBe(400);

    db.prepare("UPDATE household_members SET role = 'member', permissions = ?").run(
      JSON.stringify({ pantry: { view: true, edit: false }, recipes: { edit: false } })
    );
    expect((await request('GET', query)).status).toBe(403);
    expect((await request('POST', '/api/generated-photos', body)).status).toBe(403);
  });
});
