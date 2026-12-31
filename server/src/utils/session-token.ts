import type { getDatabase } from '../config/database.js';

type Database = ReturnType<typeof getDatabase>;

export interface SessionClaims {
  sub: string;
  email?: string;
  type?: string;
  /** Absent in tokens issued before sessions could be revoked. */
  version?: number;
}

export function sessionVersion(db: Database, userId: string): number {
  const row = db.prepare('SELECT token_version AS version FROM users WHERE id = ?').get(userId) as
    { version: number } | undefined;
  return row?.version ?? 0;
}

/** Changing the password raises the version, which ends every session issued before it. */
export function isCurrentSession(db: Database, claims: SessionClaims): boolean {
  return (claims.version ?? 0) === sessionVersion(db, claims.sub);
}
