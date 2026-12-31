/**
 * In-memory ring buffer holding the last N log entries for display in the
 * in-app logs terminal. Captures both server-side output and forwarded
 * browser logs.
 */

import { AsyncLocalStorage } from 'node:async_hooks';

export type LogLevel = 'debug' | 'info' | 'warn' | 'error' | 'log';
export type LogSource = 'server' | 'browser';

export interface LogEntry {
  timestamp: string;
  level: LogLevel;
  source: LogSource;
  message: string;
  stack?: string;
  url?: string;
  meta?: string;
}

/**
 * Whose activity is being logged. A request starts before its session is known, so its first lines
 * wait here until authentication names the household; lines nobody claims are never shown in the app.
 */
interface LogContext {
  householdId: string | null;
  waiting: LogEntry[] | null;
}

const logContext = new AsyncLocalStorage<LogContext>();
const households = new WeakMap<LogEntry, string>();

export function runWithRequestLogs<T>(run: () => T): T {
  return logContext.run({ householdId: null, waiting: [] }, run);
}

/** Background work must state its household: it would otherwise inherit the request that woke it. */
export function runWithHouseholdLogs<T>(householdId: string | null, run: () => T): T {
  return logContext.run({ householdId, waiting: null }, run);
}

export function claimRequestLogs(householdId: string | null): void {
  const context = logContext.getStore();
  if (!context?.waiting) return;
  const waiting = context.waiting;
  context.householdId = householdId;
  context.waiting = null;
  for (const entry of waiting) {
    if (householdId) households.set(entry, householdId);
    notify(entry);
  }
}

export function householdOfLog(entry: LogEntry): string | null {
  return households.get(entry) ?? null;
}

const MAX_LOGS = 1500;
const recentLogs: LogEntry[] = [];

const listeners = new Set<(entry: LogEntry) => void>();

/**
 * Suscripcion a la cola de logs. El visor de la aplicacion vive de esto: sin un unico
 * punto de salida, cada escritor (el `console` capturado, los logs que manda el
 * navegador, un `addServerLog`) tiene que acordarse de avisar al SSE, y el que no se
 * acuerda produce una pantalla de logs que no se mueve.
 *
 * Devuelve la funcion para cancelar; el listener se llama con `try/catch` porque un
 * cliente que cierra la pestana a media escritura no puede cortar el log del servidor.
 */
export function onLogEntry(listener: (entry: LogEntry) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Invite codes and session tokens travel in URLs, and whoever reads one can use it. */
export function redactSecrets(text: string): string {
  return text
    .replace(/([?&]access_token=)[^&\s"')]+/g, '$1···')
    .replace(/(\/(?:invite|join)\/)[^/?#\s"')]+/g, '$1···');
}

export function addLog(raw: LogEntry): void {
  const entry: LogEntry = { ...raw, message: redactSecrets(String(raw.message)) };
  if (raw.stack) entry.stack = redactSecrets(String(raw.stack));
  if (raw.url) entry.url = redactSecrets(String(raw.url));
  recentLogs.push(entry);
  if (recentLogs.length > MAX_LOGS) {
    recentLogs.splice(0, recentLogs.length - MAX_LOGS);
  }
  const context = logContext.getStore();
  if (context?.waiting) {
    context.waiting.push(entry);
    return;
  }
  if (context?.householdId) households.set(entry, context.householdId);
  notify(entry);
}

function notify(entry: LogEntry): void {
  // Copia del Set: un listener que se desuscribe a si mismo (el ultimo cliente del
  // stream yéndose mientras se escribe) no tiene por que romper el bucle.
  for (const listener of [...listeners]) {
    try {
      listener(entry);
    } catch {
      /* un oyente caido no se propaga */
    }
  }
}

export function getLogs(
  options: {
    limit?: number;
    level?: string;
    source?: string;
    since?: string;
    householdId?: string;
  } = {}
): LogEntry[] {
  const limit = options.limit ?? 500;
  let filtered = recentLogs.slice();

  if (options.householdId) {
    filtered = filtered.filter((l) => householdOfLog(l) === options.householdId);
  }
  if (options.level) {
    filtered = filtered.filter((l) => l.level === options.level);
  }
  if (options.source) {
    filtered = filtered.filter((l) => l.source === options.source);
  }
  if (options.since) {
    const t = Date.parse(options.since);
    if (!Number.isNaN(t)) {
      filtered = filtered.filter((l) => Date.parse(l.timestamp) >= t);
    }
  }

  // Most recent first for the "tail" view
  filtered.reverse();
  return filtered.slice(0, limit);
}

export function totalLogs(householdId?: string): number {
  return householdId
    ? recentLogs.filter((entry) => householdOfLog(entry) === householdId).length
    : recentLogs.length;
}

export function clearLogs(householdId?: string): void {
  if (!householdId) {
    recentLogs.length = 0;
    return;
  }
  const kept = recentLogs.filter((entry) => householdOfLog(entry) !== householdId);
  recentLogs.splice(0, recentLogs.length, ...kept);
}

// ANSI escape stripper so stored messages are clean plain text
const ANSI_RE = /\x1b\[[0-9;]*m/g;
export function stripAnsi(str: string): string {
  return str.replace(ANSI_RE, '');
}

function formatMessage(...args: unknown[]): string {
  return args
    .map((a) => {
      if (typeof a === 'string') return stripAnsi(a);
      if (a instanceof Error) return stripAnsi(a.stack || a.message);
      if (typeof a === 'object') {
        try {
          return JSON.stringify(a);
        } catch {
          return String(a);
        }
      }
      return String(a);
    })
    .join(' ');
}

/**
 * Patch global console so that every server-side console[log|info|warn|error]
 * ends up in the ring buffer (as well as the terminal).
 */
export function installConsoleCapture(): void {
  const original = {
    log: console.log.bind(console),
    info: console.info.bind(console),
    warn: console.warn.bind(console),
    error: console.error.bind(console),
    debug: console.debug.bind(console)
  };

  function wrap(level: LogLevel, fn: (...args: unknown[]) => void) {
    return (...args: unknown[]) => {
      fn(...args);
      const message = formatMessage(...args);
      // Avoid noisy empty lines
      if (!message.trim()) return;
      addLog({
        timestamp: new Date().toISOString(),
        level,
        source: 'server',
        message
      });
    };
  }

  console.log = wrap('log', original.log);
  console.info = wrap('info', original.info);
  console.warn = wrap('warn', original.warn);
  console.error = wrap('error', original.error);
  console.debug = wrap('debug', original.debug);
}
