import type { Database } from 'better-sqlite3';
import type { AiMessage } from './ai-client.js';

const MAX_TEXT = 100_000;

export type AiRequestText = { role: AiMessage['role']; text: string; files: string[] };

export const AI_JOB_DETAILS_TABLE = `
  CREATE TABLE IF NOT EXISTS ai_job_details (
    job_id TEXT PRIMARY KEY REFERENCES ai_jobs(id) ON DELETE CASCADE,
    request_json TEXT,
    answer TEXT,
    photo_id TEXT REFERENCES recipe_image_assets(id) ON DELETE SET NULL,
    reviews_photo INTEGER NOT NULL DEFAULT 0
  )`;

function cut(text: string): string {
  return text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT)}…` : text;
}

/** Attachments hold whole pictures and documents, so only their name is kept. */
function textOf({ role, content }: AiMessage): AiRequestText {
  if (typeof content === 'string') return { role, text: cut(content), files: [] };
  return {
    role,
    text: cut(content.flatMap((part) => (part.type === 'text' ? [part.text] : [])).join('\n\n')),
    files: content.flatMap((part) =>
      part.type === 'file'
        ? [part.file.filename]
        : part.type === 'image_url'
          ? [/^data:image\/(\w+)/.exec(part.image_url.url)?.[1] ?? 'image']
          : []
    )
  };
}

/** What people read later must never break the request itself. */
function write(jobId: string, save: () => void): void {
  try {
    save();
  } catch {
    console.warn('[AI queue] Could not save the details of a request', { jobId });
  }
}

/** A retry asks the same thing again, so its answer replaces the one before. */
export function saveAiRequest(db: Database, jobId: string, messages: AiMessage[]): void {
  write(jobId, () =>
    db
      .prepare(
        `INSERT INTO ai_job_details (job_id, request_json) VALUES (?, ?)
         ON CONFLICT(job_id) DO UPDATE SET request_json = excluded.request_json, answer = NULL`
      )
      .run(jobId, JSON.stringify(messages.map(textOf)))
  );
}

export function saveAiAnswer(db: Database, jobId: string, answer: string): void {
  write(jobId, () =>
    db.prepare('UPDATE ai_job_details SET answer = ? WHERE job_id = ?').run(cut(answer), jobId)
  );
}

export function saveAiPhoto(
  db: Database,
  jobId: string,
  photoId: string,
  reviewsPhoto: boolean
): void {
  write(jobId, () =>
    db
      .prepare(
        `INSERT INTO ai_job_details (job_id, photo_id, reviews_photo) VALUES (?, ?, ?)
         ON CONFLICT(job_id) DO UPDATE SET photo_id = excluded.photo_id,
           reviews_photo = excluded.reviews_photo`
      )
      .run(jobId, photoId, reviewsPhoto ? 1 : 0)
  );
}

/**
 * Photos made before details existed were stored the moment their review ended, right after being
 * drawn, so the time identifies both requests. Anything ambiguous stays unlinked.
 */
export function linkPastPhotos(db: Database): void {
  const endedBy = db.prepare(
    `SELECT id, created_at FROM ai_jobs
        WHERE kind = 'photo_generation' AND status = 'done' AND id <> ?
          AND datetime(finished_at) BETWEEN datetime(?, '-2 seconds') AND datetime(?)`
  );
  const ended = (when: string, except = '') => {
    const jobs = endedBy.all(except, when, when) as { id: string; created_at: string }[];
    return jobs.length === 1 ? jobs[0] : undefined;
  };
  const name = db.prepare('UPDATE ai_jobs SET subject = COALESCE(subject, ?) WHERE id = ?');
  const photos = db
    .prepare("SELECT id, alt_text, created_at FROM recipe_image_assets WHERE source_url = ''")
    .all() as { id: string; alt_text: string; created_at: string }[];
  for (const photo of photos) {
    const review = ended(photo.created_at);
    const drawing = review && ended(review.created_at, review.id);
    if (!review || !drawing) continue;
    for (const job of [drawing, review]) {
      saveAiPhoto(db, job.id, photo.id, job === review);
      name.run(photo.alt_text, job.id);
    }
  }
}
