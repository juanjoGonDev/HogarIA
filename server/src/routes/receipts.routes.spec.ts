import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Hono } from 'hono';
import jwt from 'jsonwebtoken';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { deleteUpload, resolveUploadUrl, uploadsRoot } from '../utils/uploads.js';

/**
 * La lectura de tickets por IA (HOGARIA-SPEC ## 12aj), sin montar un proveedor: lo que se
 * prueba es el ciclo que la IA no puede romper —subir valida la FIRMA del fichero, la cola
 * falla con su codigo cuando no hay configuracion, parar y reintentar dejan el ticket donde
 * toca, la revision edita las lineas, y confirmar registra la tienda, apunta precios y sube
 * la compra al inventario CON la categoria revisada—.
 */

process.env.DATABASE_PATH = ':memory:';
process.env.NODE_ENV = 'test';

type Sql = import('better-sqlite3').Database;

let app: Hono;
let db: Sql;
let closeDatabase: () => void;
let alice: { id: string; token: string };

async function makeUser(email: string, householdId: string | null = null) {
  const id = `u-${email.split('@')[0]}`;
  db.prepare(
    'INSERT INTO users (id, email, name, password_hash, household_id) VALUES (?, ?, ?, ?, ?)'
  ).run(id, email, 'Cocinera', 'hash', householdId);
  if (householdId && db.prepare('SELECT 1 FROM households WHERE id = ?').get(householdId)) {
    db.prepare(
      `INSERT INTO household_members (id, household_id, user_id, role, permissions)
       VALUES (?, ?, ?, 'member', '{}')`
    ).run(`member-${id}`, householdId, id);
  }
  const config = await import('../config/app.config.js');
  return {
    id,
    token: jwt.sign({ sub: id, email }, config.config.auth.jwtSecret, { expiresIn: '1h' })
  };
}

async function call(method: string, path: string, body?: unknown, token = alice.token) {
  const response = await app.request(`/api/receipts${path}`, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      ...(body !== undefined ? { 'content-type': 'application/json' } : {})
    },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  let payload: any = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }
  return { status: response.status, payload };
}

/** Un PNG de mentira: la firma de 8 bytes es lo que la ruta valida. */
const PNG_FIRMA = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const MAX_TICKET_BYTES = 10 * 1024 * 1024;

function archivosDeTickets(): string[] {
  const dir = join(uploadsRoot(':memory:'), 'receipts');
  return existsSync(dir) ? readdirSync(dir).sort() : [];
}

async function subirTicket(
  nombre = 'ticket.png',
  bytes: Buffer = PNG_FIRMA,
  tipo = 'image/png',
  language = 'es',
  uploadAnyway = false
) {
  const formulario = new FormData();
  if (uploadAnyway) formulario.append('uploadAnyway', 'true');
  formulario.append('file', new File([new Uint8Array(bytes)], nombre, { type: tipo }));
  const response = await app.request('/api/receipts', {
    method: 'POST',
    headers: { authorization: `Bearer ${alice.token}`, 'x-app-language': language },
    body: formulario
  });
  return { status: response.status, payload: (await response.json()) as any };
}

/** Espera a que el trabajador de la cola mueva el ticket de `queued` a otra cosa. */
async function esperarEstado(id: string, estado: string, ms = 8000): Promise<any> {
  const inicio = Date.now();
  while (Date.now() - inicio < ms) {
    const ficha = await call('GET', `/${id}`);
    if (ficha.payload?.data?.status === estado) return ficha.payload.data;
    await new Promise((resolver) => setTimeout(resolver, 150));
  }
  throw new Error(`El ticket nunca llego a ${estado}`);
}

beforeAll(async () => {
  const database = await import('../config/database.js');
  await database.initializeDatabase();
  db = database.getDatabase();
  closeDatabase = database.closeDatabase;

  const { receiptsRoutes } = await import('./receipts.routes.js');
  const { errorHandler } = await import('../middleware/error.middleware.js');
  app = new Hono();
  app.onError(errorHandler as never);
  app.route('/api/receipts', receiptsRoutes);
});

afterAll(() => closeDatabase?.());
afterEach(() => vi.unstubAllGlobals());

beforeEach(async () => {
  db.exec(
    'DELETE FROM receipt_items; DELETE FROM ai_jobs; DELETE FROM receipts; DELETE FROM stores; DELETE FROM price_observations; DELETE FROM ingredients; DELETE FROM pantry_categories; DELETE FROM ai_configs; DELETE FROM household_members; DELETE FROM users;'
  );
  alice = await makeUser(`alice-${Math.random().toString(36).slice(2)}@test.local`);
});

describe('POST / (subir)', () => {
  it('fija el idioma activo como metadato del ticket antes de encolarlo', async () => {
    const subida = await subirTicket('ticket.png', PNG_FIRMA, 'image/png', 'en');
    const recibo = db
      .prepare('SELECT ai_output_language FROM receipts WHERE id = ?')
      .get(subida.payload.data.id) as { ai_output_language: string };

    expect(subida.status).toBe(201);
    expect(recibo.ai_output_language).toBe('en');
  });

  it('un PNG valido entra en la cola con su trabajo, y la cola sin configuracion falla con NO_CONFIG', async () => {
    const subida = await subirTicket();
    expect(subida.status).toBe(201);
    expect(subida.payload.data.status).toBe('queued');
    expect(subida.payload.data.fileKind).toBe('png');
    expect(subida.payload.data.purchaseDate).toBeNull();
    expect(subida.payload.data.createdAt).toBeTruthy();

    const trabajo = db
      .prepare('SELECT * FROM ai_jobs WHERE receipt_id = ?')
      .get(subida.payload.data.id) as any;
    expect(trabajo.status).toBe('queued');

    // Sin configuracion de IA la lectura no puede ni empezar: el codigo de error es el que
    // la pantalla traduce por «configura la IA».
    const ficha = await esperarEstado(subida.payload.data.id, 'failed');
    expect(ficha.error).toBe('NO_CONFIG');
    expect(ficha.job.status).toBe('failed');
  });

  it('no persiste ni expone una clave que el proveedor repita al fallar', async () => {
    const secret = 'synthetic-receipt-provider-secret';
    const configId = 'receipt-redaction-config';
    const filesBefore = archivosDeTickets();
    vi.stubGlobal(
      'fetch',
      async () => new Response(`Provider rejected Bearer ${secret}`, { status: 401 })
    );
    db.prepare(
      `INSERT INTO ai_configs (id, user_id, name, provider, base_url, api_key, model, retry_attempts, concurrency, is_active)
       VALUES (?, ?, 'Synthetic provider', 'custom', 'https://receipt-redaction.invalid/v1', ?, 'synthetic-model', 0, 0, 1)`
    ).run(configId, alice.id, secret);

    try {
      const uploaded = await subirTicket();
      expect(uploaded.status).toBe(201);

      const detail = await esperarEstado(uploaded.payload.data.id, 'failed');
      const job = db
        .prepare('SELECT error_code, error_detail FROM ai_jobs WHERE receipt_id = ?')
        .get(uploaded.payload.data.id) as { error_code: string; error_detail: string };

      expect(job.error_code).toBe('PROVIDER');
      expect(job.error_detail).toBe('AI API error: HTTP 401');
      expect(JSON.stringify(detail.job)).not.toContain(secret);
      expect(JSON.stringify(detail)).not.toContain(secret);
    } finally {
      const root = uploadsRoot(':memory:');
      for (const file of archivosDeTickets()) {
        if (!filesBefore.includes(file)) deleteUpload(`/api/uploads/receipts/${file}`, root);
      }
    }
  });

  it('explica un HTTP 400 seguro, conserva adjuntos y falla sin repetir la petición inválida', async () => {
    const configId = 'receipt-invalid-parameter-config';
    const privateMessage = 'synthetic private provider response';
    const filesBefore = archivosDeTickets();
    let requestBody: any;
    vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
      requestBody = JSON.parse(String(init.body));
      return new Response(
        JSON.stringify({
          error: {
            type: 'invalid_request_error',
            code: 'unsupported_parameter',
            param: 'temperature',
            message: privateMessage
          }
        }),
        { status: 400, headers: { 'content-type': 'application/json' } }
      );
    });
    db.prepare(
      `INSERT INTO ai_configs
        (id, user_id, name, provider, base_url, api_key, model, temperature, retry_attempts, concurrency, is_active)
       VALUES (?, ?, 'GPT-5 synthetic', 'custom', 'https://receipt-400.invalid/v1', 'synthetic-key', 'gpt-5', 0.7, 3, 1, 1)`
    ).run(configId, alice.id);

    try {
      const uploaded = await subirTicket();
      expect(uploaded.status).toBe(201);
      const detail = await esperarEstado(uploaded.payload.data.id, 'failed');
      const stored = db
        .prepare(
          `SELECT attempts, max_attempts, provider_http_status, provider_error_type,
                  provider_error_code, provider_error_param, error_detail
           FROM ai_jobs WHERE receipt_id = ?`
        )
        .get(uploaded.payload.data.id) as Record<string, unknown>;
      const userParts = requestBody.input.find((item: any) => item.role === 'user')?.content ?? [];

      expect(stored).toMatchObject({
        attempts: 1,
        max_attempts: 4,
        provider_http_status: 400,
        provider_error_type: 'invalid_request_error',
        provider_error_code: 'unsupported_parameter',
        provider_error_param: 'temperature',
        error_detail: 'AI API error: HTTP 400'
      });
      expect(userParts.some((part: any) => part.type === 'input_image')).toBe(true);
      expect(userParts.some((part: any) => part.type === 'input_file')).toBe(true);
      expect(requestBody).not.toHaveProperty('temperature');
      expect(JSON.stringify(detail)).not.toContain(privateMessage);
      expect(JSON.stringify(detail)).toContain('unsupported_parameter');
      expect(JSON.stringify(detail)).not.toContain('synthetic-key');
    } finally {
      for (const file of archivosDeTickets()) {
        if (!filesBefore.includes(file))
          deleteUpload(`/api/uploads/receipts/${file}`, uploadsRoot(':memory:'));
      }
    }
  });

  it('lee varias fotos como un solo ticket, en orden y en la misma llamada', async () => {
    const filesBefore = archivosDeTickets();
    let requestBody: any;
    vi.stubGlobal('fetch', async (_input: unknown, init?: RequestInit) => {
      requestBody = JSON.parse(String(init?.body));
      return new Response('{}', { status: 400 });
    });
    db.prepare(
      `INSERT INTO ai_configs
        (id, user_id, name, provider, base_url, api_key, model, retry_attempts, concurrency, is_active)
       VALUES ('multi-photo', ?, 'Synthetic', 'custom', 'https://multi.invalid/v1', 'synthetic-key', 'gpt-5', 0, 1, 1)`
    ).run(alice.id);
    const fotos = [1, 2, 3].map((n) => Buffer.concat([PNG_FIRMA, Buffer.from([n])]));
    const formulario = new FormData();
    fotos.forEach((foto, n) =>
      formulario.append('file', new File([new Uint8Array(foto)], `${n}.png`, { type: 'image/png' }))
    );
    try {
      const response = await app.request('/api/receipts', {
        method: 'POST',
        headers: { authorization: `Bearer ${alice.token}` },
        body: formulario
      });
      expect(response.status).toBe(201);
      const { data } = (await response.json()) as any;
      expect(data.files).toHaveLength(3);
      expect(data.files[0]).toEqual({ url: data.fileUrl, kind: 'png' });
      await esperarEstado(data.id, 'failed');
      const contenido = requestBody.input.find((item: any) => item.role === 'user').content;
      expect(
        contenido
          .filter((part: any) => part.type === 'input_image')
          .map((part: any) => part.image_url.split(',')[1])
      ).toEqual(fotos.map((foto) => foto.toString('base64')));
      expect(JSON.stringify(contenido)).toContain('3 archivos');
      expect(db.prepare('SELECT COUNT(*) AS n FROM receipts').get()).toEqual({ n: 1 });
    } finally {
      db.prepare("DELETE FROM ai_configs WHERE id = 'multi-photo'").run();
      for (const file of archivosDeTickets())
        if (!filesBefore.includes(file))
          deleteUpload(`/api/uploads/receipts/${file}`, uploadsRoot(':memory:'));
    }
  });

  it.each([
    ['un archivo que no es un ticket', [PNG_FIRMA, Buffer.from('texto')], 415],
    ['un archivo vacio', [PNG_FIRMA, Buffer.alloc(0)], 400],
    ['mas de seis archivos', Array(7).fill(PNG_FIRMA), 413]
  ])('rechaza la subida entera con %s, sin guardar nada', async (_caso, archivos, estado) => {
    const filesBefore = archivosDeTickets();
    const formulario = new FormData();
    for (const bytes of archivos as Buffer[])
      formulario.append('file', new File([new Uint8Array(bytes)], 'x.png', { type: 'image/png' }));
    const response = await app.request('/api/receipts', {
      method: 'POST',
      headers: { authorization: `Bearer ${alice.token}` },
      body: formulario
    });
    expect(response.status).toBe(estado);
    expect(archivosDeTickets()).toEqual(filesBefore);
    expect(db.prepare('SELECT COUNT(*) AS n FROM receipts').get()).toEqual({ n: 0 });
  });

  it('quita fallidos y parados sin borrar ticket ni diagnóstico; retry restaura el fallido', async () => {
    const receiptId = 'dismissed-receipt';
    const jobId = 'dismissed-receipt-job';
    db.prepare(
      `INSERT INTO receipts (id, user_id, status, file_url, file_kind, file_name, error_code)
       VALUES (?, ?, 'failed', '/api/uploads/receipts/synthetic.png', 'png', 'synthetic.png', 'PROVIDER')`
    ).run(receiptId, alice.id);
    db.prepare(
      `INSERT INTO receipt_items (id, receipt_id, name, quantity, unit, category, price_minor)
       VALUES ('dismissed-line', ?, 'Producto sintético', 1, 'ud', 'other', 123)`
    ).run(receiptId);
    db.prepare(
      `INSERT INTO ai_jobs
        (id, user_id, kind, receipt_id, status, attempts, max_attempts, error_code,
         provider_http_status, provider_error_code, provider_error_param, diagnostic_stage)
       VALUES (?, ?, 'receipt', ?, 'failed', 4, 4, 'PROVIDER', 400,
               'unsupported_parameter', 'temperature', 'failed')`
    ).run(jobId, alice.id, receiptId);
    db.prepare(
      `INSERT INTO receipts (id, user_id, status, file_url, file_kind, file_name)
       VALUES ('dismissed-stopped-receipt', ?, 'stopped', '/api/uploads/receipts/stopped.png', 'png', 'stopped.png')`
    ).run(alice.id);
    db.prepare(
      `INSERT INTO ai_jobs (id, user_id, kind, receipt_id, status)
       VALUES ('dismissed-stopped-job', ?, 'receipt', 'dismissed-stopped-receipt', 'stopped')`
    ).run(alice.id);

    const firstDismiss = await call('DELETE', `/queue/${jobId}`);
    const repeatedDismiss = await call('DELETE', `/queue/${jobId}`);
    const stoppedDismiss = await call('DELETE', '/queue/dismissed-stopped-job');
    const queueAfterDismiss = await call('GET', '/queue');
    const detail = await call('GET', `/${receiptId}`);
    const persisted = db
      .prepare(
        `SELECT r.status AS receipt_status, r.error_code AS receipt_error,
                j.status AS job_status, j.dismissed_at, j.provider_error_code
         FROM receipts r JOIN ai_jobs j ON j.receipt_id = r.id WHERE r.id = ?`
      )
      .get(receiptId) as Record<string, unknown>;

    expect(firstDismiss).toMatchObject({ status: 200, payload: { data: { dismissed: true } } });
    expect(repeatedDismiss).toMatchObject({ status: 200, payload: { data: { dismissed: true } } });
    expect(stoppedDismiss).toMatchObject({ status: 200, payload: { data: { dismissed: true } } });
    expect(queueAfterDismiss.payload.data.jobs).toEqual([]);
    expect(detail.payload.data.status).toBe('failed');
    expect(detail.payload.data.lines).toHaveLength(1);
    expect(detail.payload.data.job).toMatchObject({
      id: jobId,
      provider_error_code: 'unsupported_parameter',
      provider_error_param: 'temperature'
    });
    expect(persisted).toMatchObject({
      receipt_status: 'failed',
      receipt_error: 'PROVIDER',
      job_status: 'failed',
      provider_error_code: 'unsupported_parameter'
    });
    expect(persisted.dismissed_at).toBeTruthy();

    const retry = await call('POST', `/${receiptId}/retry`);
    expect(retry.payload.data.requeued).toBe(true);
    const queueAfterRetry = await call('GET', '/queue');
    expect(queueAfterRetry.payload.data.jobs.map((job: any) => job.id)).toContain(jobId);
    expect(db.prepare('SELECT dismissed_at FROM ai_jobs WHERE id = ?').get(jobId)).toEqual({
      dismissed_at: null
    });
  });

  it('rechaza quitar trabajos activos y oculta los de otro usuario', async () => {
    const runningReceipt = 'active-dismiss-receipt';
    const runningJob = 'active-dismiss-job';
    db.prepare(
      `INSERT INTO receipts (id, user_id, status, file_url, file_kind)
       VALUES (?, ?, 'analyzing', '/api/uploads/receipts/active.png', 'png')`
    ).run(runningReceipt, alice.id);
    db.prepare(
      `INSERT INTO ai_jobs (id, user_id, kind, receipt_id, status)
       VALUES (?, ?, 'receipt', ?, 'running')`
    ).run(runningJob, alice.id, runningReceipt);

    const active = await call('DELETE', `/queue/${runningJob}`);
    expect(active.status).toBe(409);
    expect(
      db.prepare('SELECT status, dismissed_at FROM ai_jobs WHERE id = ?').get(runningJob)
    ).toEqual({
      status: 'running',
      dismissed_at: null
    });

    const otherUser = await makeUser('other-dismiss@test.local');
    const hidden = await call('DELETE', `/queue/${runningJob}`, undefined, otherUser.token);
    expect(hidden.status).toBe(404);
  });

  it('oculta del hogar activo los trabajos de otro hogar del mismo usuario', async () => {
    const previousHousehold = 'dismiss-previous-household';
    const activeHousehold = 'dismiss-active-household';
    db.prepare('INSERT INTO households (id, name, invite_code) VALUES (?, ?, ?)').run(
      previousHousehold,
      'Casa anterior',
      'invite-dismiss-previous'
    );
    db.prepare('INSERT INTO households (id, name, invite_code) VALUES (?, ?, ?)').run(
      activeHousehold,
      'Casa activa',
      'invite-dismiss-active'
    );
    for (const [householdId, memberId] of [
      [previousHousehold, 'dismiss-previous-member'],
      [activeHousehold, 'dismiss-active-member']
    ]) {
      db.prepare(
        `INSERT INTO household_members (id, household_id, user_id, role, permissions)
         VALUES (?, ?, ?, 'admin', '{}')`
      ).run(memberId, householdId, alice.id);
    }
    db.prepare(
      `INSERT INTO receipts (id, user_id, household_id, status, file_url, file_kind)
       VALUES ('previous-household-receipt', ?, ?, 'failed', '/api/uploads/receipts/old.png', 'png')`
    ).run(alice.id, previousHousehold);
    db.prepare(
      `INSERT INTO ai_jobs (id, user_id, household_id, kind, receipt_id, status)
       VALUES ('previous-household-job', ?, ?, 'receipt', 'previous-household-receipt', 'failed')`
    ).run(alice.id, previousHousehold);
    db.prepare('UPDATE users SET household_id = ? WHERE id = ?').run(activeHousehold, alice.id);

    const queue = await call('GET', '/queue');
    const dismiss = await call('DELETE', '/queue/previous-household-job');
    const persisted = db
      .prepare('SELECT status, dismissed_at FROM ai_jobs WHERE id = ?')
      .get('previous-household-job');

    expect(queue.status).toBe(200);
    expect(queue.payload.data.jobs).toEqual([]);
    expect(dismiss.status).toBe(404);
    expect(persisted).toEqual({ status: 'failed', dismissed_at: null });
  });

  it('serializa quitar y reintentar sin dejar un trabajo activo oculto', async () => {
    const receiptId = 'dismiss-retry-race-receipt';
    const jobId = 'dismiss-retry-race-job';
    db.prepare(
      `INSERT INTO receipts (id, user_id, status, file_url, file_kind)
       VALUES (?, ?, 'failed', '/api/uploads/receipts/race.png', 'png')`
    ).run(receiptId, alice.id);
    db.prepare(
      `INSERT INTO ai_jobs (id, user_id, kind, receipt_id, status, attempts, max_attempts)
       VALUES (?, ?, 'receipt', ?, 'failed', 1, 1)`
    ).run(jobId, alice.id, receiptId);

    const [dismiss, retry] = await Promise.all([
      call('DELETE', `/queue/${jobId}`),
      call('POST', `/${receiptId}/retry`)
    ]);
    const row = db.prepare('SELECT status, dismissed_at FROM ai_jobs WHERE id = ?').get(jobId) as {
      status: string;
      dismissed_at: string | null;
    };
    const queue = await call('GET', '/queue');
    const visible = queue.payload.data.jobs.some((job: any) => job.id === jobId);

    expect([200, 409]).toContain(dismiss.status);
    expect([200, 409]).toContain(retry.status);
    if (row.status === 'queued' || row.status === 'running') {
      expect(row.dismissed_at).toBeNull();
      expect(visible).toBe(true);
    } else if (row.dismissed_at) {
      expect(visible).toBe(false);
    } else {
      expect(visible).toBe(true);
    }
  });

  it('no persiste excerpts del parseador si el proveedor devuelve un body 200 que no es JSON', async () => {
    const secret = 'synthetic-malformed-receipt-secret';
    const configId = 'receipt-malformed-redaction-config';
    const filesBefore = archivosDeTickets();
    vi.stubGlobal('fetch', async () => new Response(`Invalid API key: ${secret}`, { status: 200 }));
    db.prepare(
      `INSERT INTO ai_configs (id, user_id, name, provider, base_url, api_key, model, retry_attempts, concurrency, is_active)
       VALUES (?, ?, 'Synthetic provider', 'custom', 'https://receipt-redaction.invalid/v1', ?, 'synthetic-model', 0, 0, 1)`
    ).run(configId, alice.id, secret);

    try {
      const uploaded = await subirTicket();
      expect(uploaded.status).toBe(201);

      const detail = await esperarEstado(uploaded.payload.data.id, 'failed');
      const job = db
        .prepare('SELECT error_code, error_detail FROM ai_jobs WHERE receipt_id = ?')
        .get(uploaded.payload.data.id) as { error_code: string; error_detail: string };

      expect(job.error_code).toBe('BAD_JSON');
      expect(job.error_detail).toBe('Invalid AI response format');
      expect(JSON.stringify(detail)).not.toContain(secret);
    } finally {
      const root = uploadsRoot(':memory:');
      for (const file of archivosDeTickets()) {
        if (!filesBefore.includes(file)) deleteUpload(`/api/uploads/receipts/${file}`, root);
      }
    }
  });

  it('la firma manda: un exe con nombre de png no pasa, y un PDF si', async () => {
    const malo = await subirTicket('ticket.png', Buffer.from('MZ\x90\x00 virus'), 'image/png');
    expect(malo.status).toBe(415);
    expect(malo.payload.error).toBe('BAD_FILE_TYPE');

    const pdf = await subirTicket('ticket.pdf', Buffer.from('%PDF-1.7 fingido'), 'application/pdf');
    expect(pdf.status).toBe(201);
    expect(pdf.payload.data.fileKind).toBe('pdf');
  });

  it('sin fichero no hay ticket', async () => {
    const response = await app.request('/api/receipts', {
      method: 'POST',
      headers: { authorization: `Bearer ${alice.token}` },
      body: new FormData()
    });
    expect(response.status).toBe(400);
  });

  it('rechaza un fichero vacío sin guardar ticket ni archivo', async () => {
    const archivosAntes = archivosDeTickets();
    const vacio = await subirTicket('vacio.png', Buffer.alloc(0));

    expect(vacio.status).toBe(400);
    expect(vacio.payload.error).toBe('EMPTY_FILE');
    expect(db.prepare('SELECT COUNT(*) AS n FROM receipts').get()).toEqual({ n: 0 });
    expect(archivosDeTickets()).toEqual(archivosAntes);
  });

  it('acepta exactamente 10 MiB por firma y la cola falla limpiamente sin proveedor', async () => {
    const archivosAntes = archivosDeTickets();
    const bytes = Buffer.alloc(MAX_TICKET_BYTES);
    PNG_FIRMA.copy(bytes);
    let fileUrl: string | undefined;

    try {
      // El MIME no es la fuente de verdad: los primeros bytes sí son una firma PNG.
      const subida = await subirTicket('limite.png', bytes, 'application/octet-stream');
      if (subida.status === 201) fileUrl = subida.payload.data.fileUrl;

      expect(subida.status).toBe(201);
      expect(subida.payload.data.fileKind).toBe('png');
      expect(fileUrl).toMatch(/^\/api\/uploads\/receipts\//);

      const ficha = await esperarEstado(subida.payload.data.id, 'failed');
      expect(ficha.error).toBe('NO_CONFIG');

      const ruta = resolveUploadUrl(fileUrl!.split('?')[0], uploadsRoot(':memory:'));
      expect(ruta).not.toBeNull();
      expect(statSync(ruta!).size).toBe(MAX_TICKET_BYTES);
    } finally {
      const root = uploadsRoot(':memory:');
      for (const file of archivosDeTickets()) {
        if (!archivosAntes.includes(file)) deleteUpload(`/api/uploads/receipts/${file}`, root);
      }
    }

    expect(archivosDeTickets()).toEqual(archivosAntes);
  });

  it('rechaza 10 MiB + 1 con FILE_TOO_LARGE antes de persistir nada', async () => {
    const archivosAntes = archivosDeTickets();
    const bytes = Buffer.alloc(MAX_TICKET_BYTES + 1);
    PNG_FIRMA.copy(bytes);
    const subida = await subirTicket('demasiado-grande.png', bytes);

    expect(subida.status).toBe(413);
    expect(subida.payload.error).toBe('FILE_TOO_LARGE');
    expect(db.prepare('SELECT COUNT(*) AS n FROM receipts').get()).toEqual({ n: 0 });
    expect(archivosDeTickets()).toEqual(archivosAntes);
  });
});

describe('la cola', () => {
  it('returns only allowlisted diagnostics for the caller ticket job', async () => {
    const receiptId = 'receipt-job-diagnostics';
    const jobId = 'receipt-job-diagnostics-id';
    const secret = 'synthetic raw provider body and bearer secret';
    db.prepare(
      `INSERT INTO receipts (id, user_id, status, file_url, file_kind)
       VALUES (?, ?, 'failed', '/api/uploads/receipts/synthetic.png', 'png')`
    ).run(receiptId, alice.id);
    db.prepare(
      `INSERT INTO ai_jobs
        (id, user_id, kind, receipt_id, status, attempts, max_attempts, error_code, error_detail,
         provider_response_id, provider_transport, provider_http_status, provider_error_type,
         provider_error_code, provider_error_param, elapsed_ms,
         diagnostic_stage, worker_trace_json)
       VALUES (?, ?, 'receipt', ?, 'failed', 4, 4, 'PROVIDER', ?, 'resp_diagnostic_123',
         'responses_background', 400, 'invalid_request_error', 'unsupported_parameter',
         'temperature', 1234, 'failed', ?)`
    ).run(
      jobId,
      alice.id,
      receiptId,
      secret,
      JSON.stringify([
        {
          at: '2026-11-03T09:34:13.000Z',
          attempt: 1,
          claimGeneration: 1,
          stage: 'worker_claimed'
        },
        {
          at: '2026-11-03T09:34:14.000Z',
          attempt: 1,
          claimGeneration: 1,
          stage: 'provider_failed',
          code: 'unsupported_parameter',
          httpStatus: 400,
          responseId: 'resp_diagnostic_123',
          elapsedMs: 1000,
          secret
        },
        {
          at: '2026-11-03T09:34:15.000Z',
          attempt: 1,
          claimGeneration: 1,
          stage: 'raw-provider-body',
          message: secret
        }
      ])
    );

    const ownDetail = await call('GET', `/${receiptId}`);
    const other = await makeUser(
      `diagnostic-other-${Math.random().toString(36).slice(2)}@test.local`
    );
    db.prepare(
      `INSERT INTO ai_jobs
        (id, user_id, kind, receipt_id, status, max_attempts, provider_response_id, created_at)
       VALUES ('foreign-receipt-job', ?, 'receipt', ?, 'failed', 1, 'resp_foreign_secret', '2099-01-01 00:00:00')`
    ).run(other.id, receiptId);
    const otherDetail = await call('GET', `/${receiptId}`, undefined, other.token);
    const ownDetailAfterForeignJob = await call('GET', `/${receiptId}`);

    expect(ownDetail.status).toBe(200);
    expect(ownDetail.payload.data.job).toMatchObject({
      id: jobId,
      status: 'failed',
      attempts: 4,
      max_attempts: 4,
      error_code: 'PROVIDER',
      provider_response_id: 'resp_diagnostic_123',
      provider_transport: 'responses_background',
      provider_http_status: 400,
      provider_error_type: 'invalid_request_error',
      provider_error_code: 'unsupported_parameter',
      provider_error_param: 'temperature',
      elapsed_ms: 1234,
      diagnostic_stage: 'failed'
    });
    expect(ownDetail.payload.data.job.created_at).toBeTruthy();
    expect(ownDetail.payload.data.job.diagnosticTrace).toEqual([
      {
        at: '2026-11-03T09:34:13.000Z',
        attempt: 1,
        claimGeneration: 1,
        stage: 'worker_claimed'
      },
      {
        at: '2026-11-03T09:34:14.000Z',
        attempt: 1,
        claimGeneration: 1,
        stage: 'provider_failed',
        code: 'unsupported_parameter',
        httpStatus: 400,
        responseId: 'resp_diagnostic_123',
        elapsedMs: 1000
      }
    ]);
    expect(Object.keys(ownDetail.payload.data.job).sort()).toEqual(
      [
        'attempts',
        'created_at',
        'diagnostic_stage',
        'elapsed_ms',
        'error_code',
        'id',
        'max_attempts',
        'provider_http_status',
        'provider_error_type',
        'provider_error_code',
        'provider_error_param',
        'provider_response_id',
        'provider_transport',
        'status',
        'diagnosticTrace'
      ].sort()
    );
    expect(JSON.stringify(ownDetail.payload.data.job)).not.toContain(secret);
    expect(ownDetail.payload.data.job.error_detail).toBeUndefined();

    const unsafeMarker = 'raw-provider-param-must-not-leak';
    db.prepare(
      `UPDATE ai_jobs SET provider_error_type = ?, provider_error_code = ?, provider_error_param = ?
       WHERE id = ?`
    ).run(unsafeMarker, unsafeMarker, unsafeMarker, jobId);
    const unsafeDetail = await call('GET', `/${receiptId}`);
    expect(unsafeDetail.payload.data.job).toMatchObject({
      provider_error_type: null,
      provider_error_code: null,
      provider_error_param: null
    });
    expect(JSON.stringify(unsafeDetail.payload.data.job)).not.toContain(unsafeMarker);
    expect(otherDetail.status).toBe(404);
    expect(JSON.stringify(otherDetail.payload)).not.toContain(secret);
    expect(ownDetailAfterForeignJob.payload.data.job.id).toBe(jobId);
    expect(JSON.stringify(ownDetailAfterForeignJob.payload.data.job)).not.toContain(
      'resp_foreign_secret'
    );

    db.prepare('UPDATE ai_jobs SET error_code = ? WHERE id = ?').run('WORKER_STALLED', jobId);
    const stalledDetail = await call('GET', `/${receiptId}`);
    expect(stalledDetail.payload.data.job.error_code).toBe('WORKER_STALLED');
    db.prepare('UPDATE ai_jobs SET error_code = ? WHERE id = ?').run('WORKER_EXCEPTION', jobId);
    const exceptionDetail = await call('GET', `/${receiptId}`);
    expect(exceptionDetail.payload.data.job.error_code).toBe('WORKER_EXCEPTION');
  });

  it('classifies a missing ticket file separately and does not spend provider retries', async () => {
    const { ensureWorker, stopWorker } = await import('../utils/ticket-queue.js');
    const configId = 'receipt-missing-file-config';
    const receiptId = 'receipt-missing-file';
    const jobId = 'receipt-missing-file-job';
    const fakeFetch = vi.fn(async () => new Response('must not reach provider', { status: 500 }));
    stopWorker();
    vi.stubGlobal('fetch', fakeFetch);
    db.prepare(
      `INSERT INTO ai_configs
        (id, user_id, name, provider, base_url, api_key, model, retry_attempts, concurrency, is_active)
       VALUES (?, ?, 'Synthetic provider', 'custom', 'https://provider.invalid/v1',
         'synthetic-key', 'synthetic-model', 3, 1, 1)`
    ).run(configId, alice.id);
    db.prepare(
      `INSERT INTO receipts (id, user_id, status, file_url, file_kind)
       VALUES (?, ?, 'queued', '/api/uploads/receipts/intentionally-missing.png', 'png')`
    ).run(receiptId, alice.id);
    db.prepare(
      `INSERT INTO ai_jobs
        (id, user_id, config_id, kind, receipt_id, status, max_attempts, queue_order,
         provider_response_id, provider_transport, provider_http_status, provider_error_type,
         provider_error_code, provider_error_param, elapsed_ms, diagnostic_stage)
       VALUES (?, ?, ?, 'receipt', ?, 'queued', 4, 1, 'resp_stale_attempt',
         'responses_background', 429, 'invalid_request_error', 'unsupported_parameter',
         'temperature', 987, 'failed')`
    ).run(jobId, alice.id, configId, receiptId);

    try {
      // Restart a clean worker so it sees this durable synthetic queued job immediately.
      ensureWorker();
      const inicio = Date.now();
      let job: any;
      while (Date.now() - inicio < 3000) {
        job = db
          .prepare(
            `SELECT status, attempts, error_code, provider_response_id, provider_transport,
                    provider_http_status, provider_error_type, provider_error_code,
                    provider_error_param, elapsed_ms, diagnostic_stage
             FROM ai_jobs WHERE id = ?`
          )
          .get(jobId);
        if (job?.status === 'failed') break;
        await new Promise((resolve) => setTimeout(resolve, 20));
      }

      expect(job).toEqual({
        status: 'failed',
        attempts: 1,
        error_code: 'FILE_MISSING',
        provider_response_id: null,
        provider_transport: null,
        provider_http_status: null,
        provider_error_type: null,
        provider_error_code: null,
        provider_error_param: null,
        elapsed_ms: null,
        diagnostic_stage: null
      });
      expect(fakeFetch).not.toHaveBeenCalled();
      const trace = db
        .prepare('SELECT worker_trace_json FROM ai_jobs WHERE receipt_id = ?')
        .get(receiptId) as { worker_trace_json: string };
      expect(JSON.parse(trace.worker_trace_json)).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ stage: 'worker_claimed' }),
          expect.objectContaining({ stage: 'worker_started' }),
          expect.objectContaining({ stage: 'runtime_started' }),
          expect.objectContaining({ stage: 'runtime_failed', code: 'FILE_MISSING' })
        ])
      );
    } finally {
      stopWorker();
    }
  });

  it('GET /queue cuenta lo que hay, y stop-all deja los tickets en stopped', async () => {
    await subirTicket();
    const b = await subirTicket('otro.pdf', Buffer.from('%PDF-1.7 otro'), 'application/pdf');
    const cola = await call('GET', '/queue');
    expect(cola.payload.data.jobs).toHaveLength(2);

    const parada = await call('POST', '/queue/stop');
    expect(parada.payload.data.detenidos + parada.payload.data.cancelados).toBeGreaterThanOrEqual(
      1
    );

    const fichaB = await call('GET', `/${b.payload.data.id}`);
    expect(['stopped', 'failed', 'queued']).toContain(fichaB.payload.data.status);
    // El trabajo parado en cola no corre mas.
    const trabajos = db.prepare('SELECT status FROM ai_jobs').all() as { status: string }[];
    for (const trabajo of trabajos) expect(trabajo.status).not.toBe('running');
  });

  it('retry devuelve el trabajo a la cola desde failed', async () => {
    const subida = await subirTicket();
    await esperarEstado(subida.payload.data.id, 'failed');
    const reintento = await call('POST', `/${subida.payload.data.id}/retry`);
    expect(reintento.payload.data.requeued).toBe(true);
    const trabajo = db
      .prepare('SELECT status FROM ai_jobs WHERE receipt_id = ?')
      .get(subida.payload.data.id) as any;
    expect(trabajo.status).toBe('queued');
    // Y volvera a fallar (sigue sin haber configuracion): el ciclo se puede repetir.
    await esperarEstado(subida.payload.data.id, 'failed');
  });

  it('la concurrencia por configuración: default ilimitado, y respeta el valor guardado', async () => {
    const { concurrenciaDe } = await import('../utils/ticket-queue.js');
    expect(concurrenciaDe(db, alice.id)).toBe(Number.POSITIVE_INFINITY);

    const id = 'cfg-conc';
    db.prepare(
      `INSERT INTO ai_configs (id, user_id, name, provider, base_url, api_key, model, concurrency, is_active)
       VALUES (?, ?, 'prueba', 'custom', 'http://localhost:9/v1', 'k', 'm', 3, 1)`
    ).run(id, alice.id);
    expect(concurrenciaDe(db, alice.id)).toBe(3);
  });
});

describe('historial completo', () => {
  it('no filtra ni abre los tickets del hogar anterior tras cambiar el hogar activo', async () => {
    const oldHousehold = 'house-receipts-old-home';
    const activeHousehold = 'house-receipts-active-home';
    db.prepare('INSERT INTO households (id, name, invite_code) VALUES (?, ?, ?)').run(
      oldHousehold,
      'Casa anterior',
      'invite-receipts-old-home'
    );
    db.prepare('INSERT INTO households (id, name, invite_code) VALUES (?, ?, ?)').run(
      activeHousehold,
      'Casa activa',
      'invite-receipts-active-home'
    );
    db.prepare(
      `INSERT INTO household_members (id, household_id, user_id, role, permissions)
       VALUES (?, ?, ?, 'admin', '{}')`
    ).run('old-home-alice', oldHousehold, alice.id);
    const oldReceiptId = 'receipt-from-old-home';
    db.prepare(
      `INSERT INTO receipts (id, user_id, household_id, status, file_url, file_kind, file_name)
       VALUES (?, ?, ?, 'review', '/api/uploads/receipts/synthetic.png', 'png', 'synthetic.png')`
    ).run(oldReceiptId, alice.id, oldHousehold);
    db.prepare(
      `INSERT INTO receipt_items (id, receipt_id, name, quantity, unit, category, price_minor)
       VALUES ('old-home-item', ?, 'Leche', 2, 'l', 'dairy', 250)`
    ).run(oldReceiptId);
    db.prepare(
      `INSERT INTO ai_jobs (id, user_id, kind, receipt_id, status)
       VALUES ('old-home-job', ?, 'receipt', ?, 'running')`
    ).run(alice.id, oldReceiptId);

    db.prepare(
      `INSERT INTO household_members (id, household_id, user_id, role, permissions)
       VALUES (?, ?, ?, 'admin', '{}')`
    ).run('active-home-alice', activeHousehold, alice.id);
    db.prepare(
      `INSERT INTO ingredients (id, user_id, household_id, name, category, quantity, unit)
       VALUES ('active-home-milk', ?, ?, 'Leche', 'dairy', 10, 'l')`
    ).run(alice.id, activeHousehold);
    db.prepare('UPDATE users SET household_id = ? WHERE id = ?').run(activeHousehold, alice.id);

    const list = await call('GET', '?scope=history');
    const detail = await call('GET', `/${oldReceiptId}`);
    const update = await call('PATCH', `/${oldReceiptId}`, { store: 'Otra tienda' });
    const confirm = await call('POST', `/${oldReceiptId}/confirm`);
    const remove = await call('DELETE', `/${oldReceiptId}`);
    const queue = await call('GET', '/queue');
    const stopQueue = await call('POST', '/queue/stop');

    expect(list.status).toBe(200);
    expect(list.payload.data.map((receipt: any) => receipt.id)).not.toContain(oldReceiptId);
    expect(detail.status).toBe(404);
    expect(detail.payload.error).toBe('RECEIPT_NOT_FOUND');
    expect(update.status).toBe(404);
    expect(confirm.status).toBe(404);
    expect(remove.status).toBe(404);
    expect(queue.payload.data.jobs.map((job: any) => job.receipt_id)).not.toContain(oldReceiptId);
    expect(stopQueue.payload.data).toEqual({ cancelados: 0, detenidos: 0 });
    expect(db.prepare('SELECT status FROM ai_jobs WHERE id = ?').get('old-home-job')).toEqual({
      status: 'running'
    });
    expect(db.prepare('SELECT status FROM receipts WHERE id = ?').get(oldReceiptId)).toEqual({
      status: 'review'
    });
    expect(db.prepare('SELECT COUNT(*) AS n FROM ingredients').get()).toEqual({ n: 1 });
    expect(db.prepare('SELECT COUNT(*) AS n FROM price_observations').get()).toEqual({ n: 0 });
    expect(
      db.prepare('SELECT quantity FROM ingredients WHERE id = ?').get('active-home-milk')
    ).toEqual({
      quantity: 10
    });

    db.prepare('UPDATE users SET household_id = ? WHERE id = ?').run(oldHousehold, alice.id);
    expect((await call('GET', `/${oldReceiptId}`)).status).toBe(200);
    expect((await call('POST', `/${oldReceiptId}/confirm`)).status).toBe(200);
    expect(
      db.prepare('SELECT quantity FROM ingredients WHERE id = ?').get('active-home-milk')
    ).toEqual({
      quantity: 10
    });
    expect(
      db
        .prepare(
          'SELECT household_id, quantity FROM ingredients WHERE name = ? AND household_id = ?'
        )
        .get('Leche', oldHousehold)
    ).toEqual({ household_id: oldHousehold, quantity: 2 });
    expect(
      db.prepare('SELECT household_id FROM price_observations WHERE source = ?').get('receipt')
    ).toEqual({
      household_id: oldHousehold
    });
  });

  it('pagina más de cien recibos terminados, ordena por compra y excluye trabajos en curso', async () => {
    const insert = db.prepare(
      `INSERT INTO receipts (id, user_id, status, store, purchase_date, file_url, file_kind, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 'png', ?)`
    );
    for (let index = 0; index < 105; index += 1) {
      const purchaseDate =
        index === 0 ? null : new Date(Date.UTC(2024, 0, index + 1)).toISOString().slice(0, 10);
      const uploadedAt = new Date(Date.UTC(2024, 0, index + 1)).toISOString();
      insert.run(
        `history-${index.toString().padStart(3, '0')}`,
        alice.id,
        index % 2 === 0 ? 'review' : 'confirmed',
        `Tienda ${index}`,
        purchaseDate,
        `/api/uploads/receipts/history-${index}.png`,
        uploadedAt
      );
    }
    for (const status of ['queued', 'analyzing']) {
      insert.run(
        `active-${status}`,
        alice.id,
        status,
        'En curso',
        null,
        `/api/uploads/receipts/active-${status}.png`,
        '2025-01-01T00:00:00.000Z'
      );
    }

    const firstPage = await call('GET', '?scope=history&limit=50&offset=0');
    expect(firstPage.status).toBe(200);
    expect(firstPage.payload.data).toHaveLength(50);
    expect(firstPage.payload.pagination).toMatchObject({ offset: 0, limit: 50, hasMore: true });
    expect(firstPage.payload.data[0].purchaseDate).toBe('2024-04-14');
    expect(
      firstPage.payload.data.every(
        (receipt: any) => !['queued', 'analyzing'].includes(receipt.status)
      )
    ).toBe(true);

    const all = [...firstPage.payload.data];
    for (let offset = 50; ; offset += 50) {
      const page = await call('GET', `?scope=history&limit=50&offset=${offset}`);
      all.push(...page.payload.data);
      if (!page.payload.pagination.hasMore) break;
    }

    expect(all).toHaveLength(105);
    expect(new Set(all.map((receipt: any) => receipt.id)).size).toBe(105);
    expect(all.at(-1)).toMatchObject({ id: 'history-000', purchaseDate: null });
  });
});

describe('buscar, filtrar y vaciar el historial', () => {
  const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
  let owner: { id: string; token: string };

  function addReceipt(id: string, values: Record<string, unknown>) {
    const row = {
      id,
      user_id: owner.id,
      status: 'confirmed',
      store: null,
      purchase_date: null,
      file_url: `/api/uploads/receipts/${id}.png`,
      file_kind: 'png',
      file_name: `${id}.png`,
      created_at: daysAgo(1),
      confirmed_at: null,
      ...values
    };
    db.prepare(
      `INSERT INTO receipts (${Object.keys(row).join(', ')})
       VALUES (${Object.keys(row)
         .map(() => '?')
         .join(', ')})`
    ).run(...Object.values(row));
  }

  const ids = async (query = '') =>
    (await call('GET', `?scope=history${query}`, undefined, owner.token)).payload.data.map(
      (receipt: any) => receipt.id
    );

  beforeEach(async () => {
    owner = await makeUser(`history-${Math.random().toString(36).slice(2)}@test.local`);
    addReceipt(`${owner.id}-old`, {
      store: 'Panadería Sol',
      purchase_date: daysAgo(90).slice(0, 10),
      created_at: daysAgo(90)
    });
    addReceipt(`${owner.id}-week`, {
      store: 'Mercado',
      purchase_date: daysAgo(7).slice(0, 10)
    });
    addReceipt(`${owner.id}-failed`, { status: 'failed', created_at: daysAgo(2) });
    db.prepare(
      `INSERT INTO receipt_items (id, receipt_id, name, quantity, category)
       VALUES (?, ?, 'Café molido', 1, 'pantry')`
    ).run(`${owner.id}-coffee`, `${owner.id}-week`);
  });

  it('pone arriba lo ultimo, aunque al ticket le falte la fecha de compra', async () => {
    expect(await ids()).toEqual([`${owner.id}-failed`, `${owner.id}-week`, `${owner.id}-old`]);
  });

  it('busca por tienda, producto y archivo sin exigir tildes', async () => {
    expect(await ids('&q=panaderia')).toEqual([`${owner.id}-old`]);
    expect(await ids('&q=CAFE')).toEqual([`${owner.id}-week`]);
    expect(await ids('&q=failed.png')).toEqual([`${owner.id}-failed`]);
    expect(await ids('&q=%25')).toEqual([]);
  });

  it('filtra por estado y fechas y cuenta los resultados', async () => {
    expect(await ids('&status=failed')).toEqual([`${owner.id}-failed`]);
    expect(await ids(`&from=${daysAgo(10).slice(0, 10)}&to=${daysAgo(5).slice(0, 10)}`)).toEqual([
      `${owner.id}-week`
    ]);
    const page = await call('GET', '?scope=history&limit=2', undefined, owner.token);
    expect(page.payload.pagination).toEqual({ offset: 0, limit: 2, total: 3, hasMore: true });
  });

  it('oculta lo antiguo sin borrar nada, salvo lo que queda por revisar', async () => {
    addReceipt(`${owner.id}-review`, { status: 'review', created_at: daysAgo(200) });
    addReceipt(`${owner.id}-late`, { created_at: daysAgo(200), confirmed_at: daysAgo(3) });
    const before = db.prepare('SELECT COUNT(*) AS n FROM receipts').get();
    const save = (days: unknown) => call('PUT', '/history/retention', { days }, owner.token);

    expect((await save(30)).status).toBe(200);
    const visible = await ids();
    expect(visible).not.toContain(`${owner.id}-old`);
    expect(visible).toEqual(
      expect.arrayContaining([`${owner.id}-review`, `${owner.id}-late`, `${owner.id}-week`])
    );
    expect(db.prepare('SELECT COUNT(*) AS n FROM receipts').get()).toEqual(before);
    expect((await call('GET', `/${owner.id}-old`, undefined, owner.token)).status).toBe(200);

    for (const invalid of [0, -1, 1.5, '30', 9999]) expect((await save(invalid)).status).toBe(400);
    expect((await save(null)).status).toBe(200);
    expect(await ids()).toContain(`${owner.id}-old`);
  });
});

describe('la revision y el confirm', () => {
  async function ticketEnRevision(bytes = PNG_FIRMA) {
    const subida = await subirTicket('ticket.png', bytes);
    const id = subida.payload.data.id;
    // Sin IA: el ticket falla, y la persona lo rescata a mano (que es la otra mitad del flujo).
    await esperarEstado(id, 'failed');
    await call('PATCH', `/${id}`, { store: 'Mercadona' });
    await call('POST', `/${id}/items`, {
      name: 'Leche entera',
      quantity: 2,
      unit: 'ud',
      category: 'dairy',
      priceMinor: 390
    });
    // 'panificadora' NO es una clave del catalogo de despensa: una categoria que no
    // existe no puede colarse en el inventario, cae a la reserva.
    await call('POST', `/${id}/items`, {
      name: 'Pan de pueblo',
      quantity: 1,
      unit: 'ud',
      category: 'panificadora',
      priceMinor: 140
    });
    return id;
  }

  it('geocodifica la dirección manual en servidor y persiste coordenadas y atribución', async () => {
    const address = `Calle sintética ${Math.random().toString(36).slice(2)}, Almería`;
    const requestUrls: URL[] = [];
    const requestHeaders: Headers[] = [];
    vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit) => {
      requestUrls.push(new URL(String(input)));
      requestHeaders.push(new Headers(init?.headers));
      return Response.json([{ lat: '36.8400', lon: '-2.4590' }]);
    });

    const id = await ticketEnRevision();
    const saved = await call('PATCH', `/${id}`, { storeAddress: address });

    expect(saved.status).toBe(200);
    expect(saved.payload.data).toMatchObject({
      storeAddress: address,
      storeLatitude: 36.84,
      storeLongitude: -2.459,
      storeAttribution: '© OpenStreetMap contributors',
      storeAttributionUrl: 'https://www.openstreetmap.org/copyright'
    });
    expect(requestUrls).toHaveLength(1);
    expect(requestUrls[0]!.searchParams.get('q')).toBe(address);
    expect(requestUrls[0]!.searchParams.get('format')).toBe('jsonv2');
    expect(requestUrls[0]!.searchParams.get('limit')).toBe('1');
    expect(requestHeaders[0]!.get('user-agent')).toMatch(/HogarIA/iu);
    expect(JSON.stringify(saved.payload)).not.toContain(alice.token);

    const persisted = db
      .prepare(
        `SELECT store_address, store_address_manual, store_latitude, store_longitude,
                store_attribution, store_attribution_url
         FROM receipts WHERE id = ?`
      )
      .get(id);
    expect(persisted).toEqual({
      store_address: address,
      store_address_manual: 1,
      store_latitude: 36.84,
      store_longitude: -2.459,
      store_attribution: '© OpenStreetMap contributors',
      store_attribution_url: 'https://www.openstreetmap.org/copyright'
    });
  });

  it('mantiene la dirección ante un fallo temporal y reintenta coordenadas pendientes', async () => {
    const address = `Calle sin coordenadas ${Math.random().toString(36).slice(2)}`;
    let geocodeResponse: Response = new Response('remote details must not be stored', {
      status: 503
    });
    let requestCount = 0;
    vi.stubGlobal('fetch', async () => {
      requestCount++;
      return geocodeResponse;
    });
    const id = await ticketEnRevision();

    const savedWithoutMatch = await call('PATCH', `/${id}`, { storeAddress: address });
    expect(savedWithoutMatch.status).toBe(200);
    expect(savedWithoutMatch.payload.data).toMatchObject({
      storeAddress: address,
      storeLatitude: null,
      storeLongitude: null
    });

    // Re-enviar la misma dirección reintenta cuando aún faltan coordenadas.
    geocodeResponse = Response.json([{ lat: '36.84', lon: '-2.459' }]);
    const retried = await call('PATCH', `/${id}`, { storeAddress: address });
    expect(retried.status).toBe(200);
    expect(retried.payload.data).toMatchObject({
      storeAddress: address,
      storeLatitude: 36.84,
      storeLongitude: -2.459
    });
    expect(requestCount).toBe(2);
  });

  it('permite guardar tienda y fecha en cola o análisis sin cambiar el estado', async () => {
    for (const status of ['queued', 'analyzing'] as const) {
      const id = `editable-${status}`;
      db.prepare(
        `INSERT INTO receipts (id, user_id, status, file_url, file_kind)
         VALUES (?, ?, ?, '/uploads/synthetic-active.png', 'png')`
      ).run(id, alice.id, status);

      const updated = await call('PATCH', `/${id}`, {
        store: `  Tienda ${status}  `,
        purchaseDate: '2024-02-29'
      });

      expect(updated.status).toBe(200);
      expect(updated.payload.data).toMatchObject({
        id,
        status,
        store: `Tienda ${status}`,
        purchaseDate: '2024-02-29'
      });
      expect(
        db.prepare('SELECT store_manual, purchase_date_manual FROM receipts WHERE id = ?').get(id)
      ).toEqual({ store_manual: 1, purchase_date_manual: 1 });
    }
  });

  it('las lineas se editan una a una: categoria, precio, oferta y cantidad', async () => {
    const id = await ticketEnRevision();
    const ficha = await call('GET', `/${id}`);
    const primera = ficha.payload.data.lines[0];

    const editada = await call('PATCH', `/${id}/items/${primera.id}`, {
      category: 'other',
      priceMinor: 350,
      offer: { buy: 3, take: 2 }
    });
    expect(editada.status).toBe(200);

    const despues = await call('GET', `/${id}`);
    expect(despues.payload.data.lines[0].category).toBe('other');
    expect(despues.payload.data.lines[0].priceMinor).toBe(350);
    expect(despues.payload.data.lines[0].offer).toEqual({ buy: 3, take: 2 });
    expect(despues.payload.data.lines[0].quantity).toBe(2);
  });

  it('actualiza todos los campos opcionales de una linea, permite limpiarlos y acepta PATCH vacio', async () => {
    const id = await ticketEnRevision();
    const ficha = await call('GET', `/${id}`);
    const primera = ficha.payload.data.lines[0];

    const establecida = await call('PATCH', `/${id}/items/${primera.id}`, {
      name: 'Leche nueva',
      quantity: 3,
      unit: 'L',
      category: 'dairy',
      priceMinor: 599,
      offer: { buy: 3, take: 2 },
      note: 'revisado'
    });
    expect(establecida.status).toBe(200);

    const limpiada = await call('PATCH', `/${id}/items/${primera.id}`, {
      name: 'Leche nueva',
      quantity: 3,
      unit: null,
      category: null,
      priceMinor: null,
      offer: null,
      note: null
    });
    expect(limpiada.status).toBe(200);

    const vacia = await call('PATCH', `/${id}/items/${primera.id}`, {});
    expect(vacia.status).toBe(200);

    const despues = await call('GET', `/${id}`);
    expect(despues.payload.data.lines[0]).toMatchObject({
      id: primera.id,
      name: 'Leche nueva',
      quantity: 3,
      unit: null,
      category: 'other',
      priceMinor: null,
      offer: null,
      note: null
    });
  });

  it('confirmar registra la tienda, apunta el precio y sube la compra al inventario con SU categoria', async () => {
    const id = await ticketEnRevision();
    const confirmado = await call('POST', `/${id}/confirm`);
    expect(confirmado.status).toBe(200);
    expect(confirmado.payload.data).toMatchObject({ pricesRecorded: 2, store: 'Mercadona' });
    expect(confirmado.payload.data.pantryMoved + confirmado.payload.data.pantryMerged).toBe(2);

    // La tienda detectada queda registrada para la casa.
    const tienda = db.prepare('SELECT name FROM stores').all() as { name: string }[];
    expect(tienda.map((fila) => fila.name)).toContain('Mercadona');

    // El precio con su tienda y su cantidad: lo que la ficha del articulo pinta despues.
    const precio = db
      .prepare('SELECT * FROM price_observations WHERE product_name = ?')
      .get('Leche entera') as any;
    expect(precio).toMatchObject({
      store_name: 'Mercadona',
      price_minor: 390,
      quantity: 2,
      unit: (db.prepare('SELECT unit FROM receipt_items WHERE name = ?').get('Leche entera') as any)
        .unit,
      source: 'receipt'
    });

    // Y la ficha del inventario nace en la categoria revisada, no en la reserva.
    const leche = db.prepare('SELECT * FROM ingredients WHERE name = ?').get('Leche entera') as any;
    expect(leche).toMatchObject({ category: 'dairy', quantity: 2, unit: 'unit' });
    const pan = db.prepare('SELECT * FROM ingredients WHERE name = ?').get('Pan de pueblo') as any;
    expect(pan.category).toBe('other');

    const photoJobs = db
      .prepare(
        `SELECT i.name, s.status, j.kind FROM product_image_searches s
         JOIN ingredients i ON i.id = s.ingredient_id
         JOIN ai_jobs j ON j.id = s.job_id
        ORDER BY i.name`
      )
      .all() as { name: string; status: string; kind: string }[];
    expect(photoJobs.map((job) => job.name)).toEqual(['Leche entera', 'Pan de pueblo']);
    expect(photoJobs.every((job) => ['queued', 'running', 'complete'].includes(job.status))).toBe(
      true
    );
    expect(photoJobs.every((job) => job.kind === 'product_image_search')).toBe(true);

    // Confirmado no se puede confirmar otra vez; sus metadatos pueden corregirse sin repetir efectos.
    expect((await call('POST', `/${id}/confirm`)).status).toBe(409);
    expect((await call('PATCH', `/${id}`, { store: 'Lidl' })).status).toBe(200);
  });

  it('conserva en el inventario una categoría nueva del catálogo al confirmar el ticket', async () => {
    const id = await ticketEnRevision();
    db.prepare(
      `INSERT INTO pantry_categories (id, user_id, household_id, key, name, color, position)
       VALUES (?, ?, NULL, ?, ?, '#8E5AC8', 30)`
    ).run('receipt-care-category', alice.id, 'cuidado personal', 'Cuidado personal');
    const detail = await call('GET', `/${id}`);
    const lineId = detail.payload.data.lines[0].id;
    const categorized = await call('PATCH', `/${id}/items/${lineId}`, {
      category: 'cuidado personal'
    });
    expect(categorized.status).toBe(200);

    const confirmed = await call('POST', `/${id}/confirm`);
    expect(confirmed.status).toBe(200);
    expect(
      db.prepare('SELECT category FROM ingredients WHERE name = ?').get('Leche entera')
    ).toEqual({ category: 'cuidado personal' });
  });

  it('separa sucursales con el mismo nombre y vincula cada precio a su dirección', async () => {
    const locations = new Map([
      ['Mercadona Almería Centro', { lat: '36.8400', lon: '-2.4590' }],
      ['Mercadona Huelva Centro', { lat: '37.2580', lon: '-6.9500' }]
    ]);
    vi.stubGlobal('fetch', async (input: string | URL | Request) => {
      const address = new URL(String(input)).searchParams.get('q');
      const location = address ? locations.get(address) : undefined;
      return Response.json(location ? [location] : []);
    });

    const almeriaReceiptId = await ticketEnRevision();
    const huelvaReceiptId = await ticketEnRevision();
    expect(
      (await call('PATCH', `/${almeriaReceiptId}`, { storeAddress: 'Mercadona Almería Centro' }))
        .status
    ).toBe(200);
    expect(
      (await call('PATCH', `/${huelvaReceiptId}`, { storeAddress: 'Mercadona Huelva Centro' }))
        .status
    ).toBe(200);
    expect((await call('POST', `/${almeriaReceiptId}/confirm`)).status).toBe(200);
    expect((await call('POST', `/${huelvaReceiptId}/confirm`)).status).toBe(200);

    const branches = db
      .prepare(
        `SELECT id, address, normalized_address FROM stores
         WHERE name = 'Mercadona' AND normalized_address IS NOT NULL
         ORDER BY normalized_address`
      )
      .all() as { id: string; address: string; normalized_address: string }[];
    expect(branches).toHaveLength(2);
    expect(branches.map((branch) => branch.address)).toEqual([
      'Mercadona Almería Centro',
      'Mercadona Huelva Centro'
    ]);

    const observations = db
      .prepare(
        `SELECT receipt_id, store_id, store_name FROM price_observations
         WHERE receipt_id IN (?, ?) AND source = 'receipt'`
      )
      .all(almeriaReceiptId, huelvaReceiptId) as {
      receipt_id: string;
      store_id: string | null;
      store_name: string | null;
    }[];
    expect(observations).toHaveLength(4);
    for (const observation of observations) {
      expect(observation.store_name).toBe('Mercadona');
      const expectedAddress =
        observation.receipt_id === almeriaReceiptId
          ? 'Mercadona Almería Centro'
          : 'Mercadona Huelva Centro';
      expect(branches.find((branch) => branch.address === expectedAddress)?.id).toBe(
        observation.store_id
      );
    }
  });

  it('reanuda la búsqueda asíncrona para una ficha ya conocida sin imagen', async () => {
    db.prepare(
      `INSERT INTO ingredients (id, user_id, name, category, quantity, unit, location, image)
       VALUES ('legacy-bread', ?, 'Pan de pueblo', 'other', 0, 'ud', 'pantry', NULL)`
    ).run(alice.id);
    const id = await ticketEnRevision();

    expect((await call('POST', `/${id}/confirm`)).status).toBe(200);

    const photoJobs = db
      .prepare(
        `SELECT i.name, s.status, j.kind FROM product_image_searches s
         JOIN ingredients i ON i.id = s.ingredient_id
         JOIN ai_jobs j ON j.id = s.job_id
        ORDER BY i.name`
      )
      .all() as { name: string; status: string; kind: string }[];
    expect(photoJobs.map((job) => job.name)).toEqual(['Leche entera', 'Pan de pueblo']);
    expect(photoJobs.every((job) => ['queued', 'running', 'complete'].includes(job.status))).toBe(
      true
    );
    expect(photoJobs.every((job) => job.kind === 'product_image_search')).toBe(true);
  });

  it('corrige tienda y fecha tras confirmar sin duplicar stock ni observaciones', async () => {
    const id = await ticketEnRevision();
    await call('PATCH', `/${id}`, { store: 'Mercadona Centro', purchaseDate: '2024-02-29' });
    const confirmado = await call('POST', `/${id}/confirm`);
    expect(confirmado.status).toBe(200);

    const otraLectura = await call('POST', `/${id}/retry`);
    expect(otraLectura.status).toBe(409);
    expect((await call('GET', `/${id}`)).payload.data.status).toBe('confirmed');

    const stockAntes = db.prepare('SELECT name, quantity FROM ingredients ORDER BY name').all();
    const preciosAntes = db.prepare('SELECT COUNT(*) AS n FROM price_observations').get();
    const correccion = await call('PATCH', `/${id}`, {
      store: 'Tienda corregida',
      purchaseDate: '2025-03-01'
    });

    expect(correccion.status).toBe(200);
    expect(correccion.payload.data).toMatchObject({
      status: 'confirmed',
      store: 'Tienda corregida',
      purchaseDate: '2025-03-01'
    });
    const reabierto = await call('GET', `/${id}`);
    expect(reabierto.payload.data).toMatchObject({
      store: 'Tienda corregida',
      purchaseDate: '2025-03-01'
    });
    expect(
      db.prepare('SELECT store_manual, purchase_date_manual FROM receipts WHERE id = ?').get(id)
    ).toEqual({ store_manual: 1, purchase_date_manual: 1 });
    expect(db.prepare('SELECT name, quantity FROM ingredients ORDER BY name').all()).toEqual(
      stockAntes
    );
    expect(db.prepare('SELECT COUNT(*) AS n FROM price_observations').get()).toEqual(preciosAntes);
  });

  function observedDates(receiptId: string): string[] {
    return (
      db
        .prepare(
          'SELECT observed_at FROM price_observations WHERE receipt_id = ? ORDER BY product_name'
        )
        .all(receiptId) as { observed_at: string }[]
    ).map((row) => row.observed_at);
  }

  it('guarda en el historial la fecha del ticket y no la del escaneo', async () => {
    const id = await ticketEnRevision();
    await call('PATCH', `/${id}`, { purchaseDate: '2026-01-05' });

    expect((await call('POST', `/${id}/confirm`)).status).toBe(200);

    expect(observedDates(id)).toEqual(['2026-01-05', '2026-01-05']);
  });

  it('usa el momento de confirmar cuando el ticket no tiene fecha', async () => {
    const id = await ticketEnRevision();

    await call('POST', `/${id}/confirm`);

    const today = (db.prepare("SELECT date('now') AS day").get() as { day: string }).day;
    expect(observedDates(id).map((value) => value.slice(0, 10))).toEqual([today, today]);
  });

  it('cambiar la fecha de un ticket confirmado corrige sus precios y ningún otro', async () => {
    const id = await ticketEnRevision();
    const untouched = await ticketEnRevision();
    await call('PATCH', `/${untouched}`, { purchaseDate: '2026-01-02' });
    await call('POST', `/${id}/confirm`);
    await call('POST', `/${untouched}/confirm`);

    await call('PATCH', `/${id}`, { purchaseDate: '2024-02-29' });

    expect(observedDates(id)).toEqual(['2024-02-29', '2024-02-29']);
    expect(observedDates(untouched)).toEqual(['2026-01-02', '2026-01-02']);
  });

  it('cambiar solo la tienda de un ticket confirmado conserva la fecha de sus precios', async () => {
    const id = await ticketEnRevision();
    await call('PATCH', `/${id}`, { purchaseDate: '2026-01-05' });
    await call('POST', `/${id}/confirm`);

    await call('PATCH', `/${id}`, { store: 'Tienda corregida' });

    expect(observedDates(id)).toEqual(['2026-01-05', '2026-01-05']);
  });

  it('vaciar la fecha de un ticket confirmado vuelve al momento de la confirmación', async () => {
    const id = await ticketEnRevision();
    await call('PATCH', `/${id}`, { purchaseDate: '2026-01-05' });
    await call('POST', `/${id}/confirm`);
    db.prepare("UPDATE receipts SET confirmed_at = '2026-01-30 09:15:00' WHERE id = ?").run(id);

    await call('PATCH', `/${id}`, { purchaseDate: null });

    expect(observedDates(id)).toEqual(['2026-01-30 09:15:00', '2026-01-30 09:15:00']);
  });

  it('rechaza una fecha futura sin cambiar el ticket ni sus precios', async () => {
    const id = await ticketEnRevision();
    await call('PATCH', `/${id}`, { purchaseDate: '2026-01-05' });
    await call('POST', `/${id}/confirm`);
    const future = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);

    const result = await call('PATCH', `/${id}`, { store: 'Otra', purchaseDate: future });

    expect(result.status).toBe(400);
    expect((await call('GET', `/${id}`)).payload.data).toMatchObject({
      store: 'Mercadona',
      purchaseDate: '2026-01-05'
    });
    expect(observedDates(id)).toEqual(['2026-01-05', '2026-01-05']);
  });

  it('rechaza una fecha civil imposible y deja la ficha intacta', async () => {
    const id = await ticketEnRevision();
    await call('PATCH', `/${id}`, { store: 'Mercadona', purchaseDate: '2026-02-29' });

    const before = await call('GET', `/${id}`);
    const invalid = await call('PATCH', `/${id}`, { purchaseDate: '2026-02-29' });
    const after = await call('GET', `/${id}`);

    expect(invalid.status).toBe(400);
    expect(after.payload.data.purchaseDate).toBe(before.payload.data.purchaseDate ?? null);
    expect(after.payload.data.store).toBe(before.payload.data.store);
  });

  it('mantiene los metadatos aislados del ticket de otra persona', async () => {
    const id = await ticketEnRevision();
    const other = await makeUser(`other-${Math.random().toString(36).slice(2)}@test.local`);

    const result = await call(
      'PATCH',
      `/${id}`,
      { store: 'Intrusa', purchaseDate: '2024-02-29' },
      other.token
    );

    expect(result.status).toBe(404);
    expect((await call('GET', `/${id}`)).payload.data.store).toBe('Mercadona');
    const otherHistory = await call('GET', '?scope=history', undefined, other.token);
    expect(otherHistory.payload.data.map((receipt: any) => receipt.id)).not.toContain(id);
  });

  it('permite a otra persona del mismo hogar corregir los metadatos compartidos', async () => {
    const householdId = 'house-receipts-metadata';
    db.prepare('INSERT INTO households (id, name, invite_code) VALUES (?, ?, ?)').run(
      householdId,
      'Casa sintética',
      'invite-receipts-metadata'
    );
    db.prepare('UPDATE users SET household_id = ? WHERE id = ?').run(householdId, alice.id);
    db.prepare(
      `INSERT INTO household_members (id, household_id, user_id, role, permissions)
       VALUES (?, ?, ?, 'admin', '{}')`
    ).run(`member-${alice.id}`, householdId, alice.id);
    const id = await ticketEnRevision();
    const member = await makeUser(
      `member-${Math.random().toString(36).slice(2)}@test.local`,
      householdId
    );
    const other = await ticketEnRevision();
    await call('POST', `/${other}/confirm`);
    await call('POST', `/${id}/confirm`);

    const updated = await call(
      'PATCH',
      `/${id}`,
      { store: 'Tienda del hogar', purchaseDate: '2024-02-29' },
      member.token
    );

    expect(observedDates(id)).toEqual(['2024-02-29', '2024-02-29']);
    expect(
      db
        .prepare(
          `SELECT DISTINCT p.store_name, p.store_id = r.store_id AS linked
           FROM price_observations p JOIN receipts r ON r.id = p.receipt_id WHERE r.id = ?`
        )
        .all(id)
    ).toEqual([{ store_name: 'Tienda del hogar', linked: 1 }]);
    expect(
      db
        .prepare('SELECT DISTINCT store_name FROM price_observations WHERE receipt_id = ?')
        .all(other)
    ).toEqual([{ store_name: 'Mercadona' }]);

    expect(updated.status).toBe(200);
    expect(updated.payload.data).toMatchObject({
      store: 'Tienda del hogar',
      purchaseDate: '2024-02-29'
    });
    const sharedHistory = await call('GET', '?scope=history', undefined, member.token);
    expect(sharedHistory.payload.data.map((receipt: any) => receipt.id)).toContain(id);
  });

  it('un ticket sin hogar entra en la casa activa al confirmarlo, con sus categorias y su stock', async () => {
    const id = await ticketEnRevision();
    const householdId = 'house-adopts-receipt';
    db.prepare('INSERT INTO households (id, name, invite_code) VALUES (?, ?, ?)').run(
      householdId,
      'Casa sintética',
      'invite-adopts-receipt'
    );
    db.prepare(
      `INSERT INTO household_members (id, household_id, user_id, role, permissions)
       VALUES ('adopts-receipt-member', ?, ?, 'admin', '{}')`
    ).run(householdId, alice.id);
    db.prepare('UPDATE users SET household_id = ? WHERE id = ?').run(householdId, alice.id);
    db.prepare(
      `INSERT INTO pantry_categories (id, user_id, household_id, key, name, color, position)
       VALUES ('house-pets', ?, ?, 'mascotas', 'Mascotas', '#123456', 50)`
    ).run(alice.id, householdId);
    db.prepare(
      `INSERT INTO ingredients (id, user_id, household_id, name, category, quantity, unit)
       VALUES ('house-milk', ?, ?, 'Leche entera', 'dairy', 10, 'ud')`
    ).run(alice.id, householdId);
    await call('POST', `/${id}/items`, { name: 'Pienso', category: 'mascotas', priceMinor: 450 });

    expect((await call('POST', `/${id}/confirm`)).status).toBe(200);

    expect(
      db
        .prepare('SELECT name, category, quantity, household_id FROM ingredients ORDER BY name')
        .all()
    ).toEqual([
      { name: 'Leche entera', category: 'dairy', quantity: 12, household_id: householdId },
      { name: 'Pan de pueblo', category: 'other', quantity: 1, household_id: householdId },
      { name: 'Pienso', category: 'mascotas', quantity: 1, household_id: householdId }
    ]);
    for (const table of ['receipts', 'price_observations', 'ai_jobs']) {
      expect(db.prepare(`SELECT DISTINCT household_id FROM ${table}`).all(), table).toEqual([
        { household_id: householdId }
      ]);
    }
  });

  it('sin casa activa el ticket confirmado sigue siendo personal', async () => {
    const id = await ticketEnRevision();
    expect((await call('POST', `/${id}/confirm`)).status).toBe(200);
    expect(db.prepare('SELECT DISTINCT household_id FROM ingredients').all()).toEqual([
      { household_id: null }
    ]);
    expect(db.prepare('SELECT household_id FROM receipts WHERE id = ?').get(id)).toEqual({
      household_id: null
    });
  });

  it('confirmar de nuevo con stock existente SUMA unidades en vez de duplicar la ficha', async () => {
    const id = await ticketEnRevision();
    await call('POST', `/${id}/confirm`);
    const leche = db
      .prepare('SELECT quantity FROM ingredients WHERE name = ?')
      .get('Leche entera') as any;
    expect(leche.quantity).toBe(2);

    // Otro ticket con la misma compra: la ficha ya existe, se suman las unidades.
    const otro = await ticketEnRevision(Buffer.concat([PNG_FIRMA, Buffer.from('otro')]));
    await call('POST', `/${otro}/confirm`);
    const despues = db
      .prepare('SELECT quantity FROM ingredients WHERE name = ?')
      .get('Leche entera') as any;
    expect(despues.quantity).toBe(4);
  });

  it('un ticket sin lineas no se confirma', async () => {
    const subida = await subirTicket();
    await esperarEstado(subida.payload.data.id, 'failed');
    const confirmado = await call('POST', `/${subida.payload.data.id}/confirm`);
    expect(confirmado.status).toBe(409);
    expect(confirmado.payload.error).toBe('NO_LINES');
  });

  it('borrar un ticket se lleva sus lineas y su trabajo', async () => {
    const id = await ticketEnRevision();
    const borrado = await call('DELETE', `/${id}`);
    expect(borrado.status).toBe(200);
    expect(db.prepare('SELECT COUNT(*) AS n FROM receipts').get()).toMatchObject({ n: 0 });
    expect(db.prepare('SELECT COUNT(*) AS n FROM receipt_items').get()).toMatchObject({ n: 0 });
    expect(db.prepare('SELECT COUNT(*) AS n FROM ai_jobs').get()).toMatchObject({ n: 0 });
  });
});

describe('tickets duplicados', () => {
  type Line = [name: string, price: number | null];
  const SHOPPING: Line[] = [
    ['Leche entera', 95],
    ['Pan de molde', 140],
    ['Tomate', 219],
    ['Arroz', 130]
  ];

  function add(id: string, values: Record<string, unknown> = {}, lines: Line[] = SHOPPING) {
    const row = {
      user_id: alice.id,
      household_id: null,
      status: 'confirmed',
      store: 'Mercado Norte',
      purchase_date: '2026-12-30',
      total_minor: 584,
      file_url: '/api/uploads/receipts/x.png',
      file_kind: 'png',
      ...values
    };
    const keys = Object.keys(row);
    db.prepare(
      `INSERT INTO receipts (id, ${keys.join(', ')}) VALUES (?${', ?'.repeat(keys.length)})`
    ).run(id, ...Object.values(row));
    for (const [index, [name, price]] of lines.entries()) {
      db.prepare(
        `INSERT INTO receipt_items (id, receipt_id, name, quantity, category, price_minor)
         VALUES (?, ?, ?, 1, 'other', ?)`
      ).run(`${id}-${index}`, id, name, price);
    }
  }
  const duplicateOf = async (id: string) => (await call('GET', `/${id}`)).payload.data.duplicate;

  it('reconoce otra foto del mismo ticket aunque la IA lo escriba distinto', async () => {
    add('first');
    add('again', { status: 'review', store: 'MERCADO NORTE S.A.' }, [
      ['Leche ent. brik', 95],
      ['Molde blanco', 140],
      ['Tomate', 219],
      ['Arroz', 130]
    ]);
    expect(await duplicateOf('again')).toEqual({
      id: 'first',
      store: 'Mercado Norte',
      purchaseDate: '2026-12-30',
      totalMinor: 584,
      similarity: 100
    });
    const listed = (await call('GET', '?scope=history')).payload.data;
    expect(listed.find(({ id }: any) => id === 'again').duplicate.id).toBe('first');
    expect(listed.find(({ id }: any) => id === 'first').duplicate).toBeNull();
  });

  it.each([
    ['la misma compra otro día', { purchase_date: '2026-12-23' }, SHOPPING],
    ['otra compra del mismo día', { total_minor: 310 }, [['Detergente', 310] as Line]],
    ['un ticket del que casi no se sabe nada', { purchase_date: null, total_minor: null }, SHOPPING]
  ])('no avisa por %s', async (_name, values, lines) => {
    add('first');
    add('other', { status: 'review', ...values }, lines);
    expect(await duplicateOf('other')).toBeNull();
  });

  it('avisa aunque se haya leído mal el total o falte la fecha', async () => {
    add('first');
    add('bad-total', { status: 'review', total_minor: 999 });
    add('no-date', { status: 'review', purchase_date: null });
    expect((await duplicateOf('bad-total')).similarity).toBe(80);
    expect((await duplicateOf('no-date')).similarity).toBe(100);
  });

  it('entre dos sin confirmar señala solo el que se subió después', async () => {
    add('first', { status: 'review' });
    add('second', { status: 'review' });
    expect(await duplicateOf('first')).toBeNull();
    expect((await duplicateOf('second')).id).toBe('first');
  });

  it('nunca compara con el ticket de otra persona', async () => {
    const other = await makeUser(`other-${Date.now()}@test.local`);
    add('foreign', { user_id: other.id });
    add('mine', { status: 'review' });
    expect(await duplicateOf('mine')).toBeNull();
  });

  it('no confirma sin respuesta y archivarlo no toca nada más', async () => {
    add('first');
    add('again', { status: 'review' });
    const counts = () =>
      db
        .prepare(
          `SELECT (SELECT COUNT(*) FROM ingredients) AS stock,
                  (SELECT COUNT(*) FROM price_observations) AS prices`
        )
        .get();
    const before = counts();
    expect((await call('POST', '/again/confirm')).payload).toMatchObject({
      error: 'RECEIPT_DUPLICATE',
      data: { id: 'first' }
    });
    expect((await call('POST', '/again/duplicate', { same: true })).status).toBe(200);
    expect((await call('GET', '/again')).payload.data).toMatchObject({
      status: 'stopped',
      archivedAsDuplicate: true,
      duplicate: { id: 'first' }
    });
    expect((await call('POST', '/again/confirm')).status).toBe(409);
    expect(counts()).toEqual(before);

    expect((await call('POST', '/again/duplicate', { same: false })).status).toBe(200);
    expect((await call('GET', '/again')).payload.data).toMatchObject({
      status: 'review',
      archivedAsDuplicate: false,
      duplicate: null
    });
    expect((await call('POST', '/again/confirm')).status).toBe(200);
  });

  it('solo acepta respuestas a un aviso que existe', async () => {
    add('only', { status: 'review' });
    expect((await call('POST', '/only/duplicate', { same: true })).status).toBe(409);
    expect((await call('POST', '/only/duplicate', { same: false })).status).toBe(409);
    expect((await call('POST', '/only/duplicate', {})).status).toBe(400);
    expect((await call('POST', '/missing/duplicate', { same: true })).status).toBe(404);
  });

  it('un archivo ya subido se avisa sin guardar ni leer nada, y se puede insistir', async () => {
    const bytes = Buffer.concat([PNG_FIRMA, Buffer.from('ticket-original')]);
    const first = (await subirTicket('uno.png', bytes)).payload.data.id;
    await esperarEstado(first, 'failed');
    db.prepare("UPDATE receipts SET status = 'confirmed' WHERE id = ?").run(first);
    const files = archivosDeTickets();

    const repeated = await subirTicket('dos.png', bytes);
    expect(repeated.status).toBe(409);
    expect(repeated.payload).toMatchObject({ error: 'RECEIPT_DUPLICATE', data: { id: first } });
    expect(db.prepare('SELECT COUNT(*) FROM receipts').pluck().get()).toBe(1);
    expect(archivosDeTickets()).toEqual(files);
    const sameSize = Buffer.concat([PNG_FIRMA, Buffer.from('ticket-distinto')]);
    expect((await subirTicket('otro.png', sameSize)).status).toBe(201);

    const anyway = await subirTicket('dos.png', bytes, 'image/png', 'es', true);
    expect(anyway.status).toBe(201);
    const stored = db
      .prepare('SELECT duplicate_ignored FROM receipts WHERE id = ?')
      .pluck()
      .get(anyway.payload.data.id);
    expect(stored).toBe(1);
  });

  it('un archivo cuya lectura falló se vuelve a subir sin aviso', async () => {
    await esperarEstado((await subirTicket()).payload.data.id, 'failed');
    expect((await subirTicket()).status).toBe(201);
  });
});
