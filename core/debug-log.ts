/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

declare const __APP_VERSION__: string | undefined;
declare const __BUILD_DATE__: string | undefined;

export const APP_VERSION =
  typeof __APP_VERSION__ !== 'undefined' && __APP_VERSION__ ? __APP_VERSION__ : '0.7.1-diag.1';

export const BUILD_DATE =
  typeof __BUILD_DATE__ !== 'undefined' && __BUILD_DATE__ ? __BUILD_DATE__ : '2026-12-10';

export type DebugLogLevel = 'info' | 'warn' | 'error' | 'success';

export interface DebugLogEntry {
  id: number;
  ts: number;
  timeStr: string;
  level: DebugLogLevel;
  source: string;
  message: string;
  details?: string;
}

const MAX_LOG_ENTRIES = 250;
let nextId = 1;
let entries: DebugLogEntry[] = [];
let activeTransport: string = 'none';
const listeners = new Set<() => void>();
let globalHooksInstalled = false;

function formatTime(ts: number): string {
  const d = new Date(ts);
  const pad = (n: number, len = 2) => String(n).padStart(len, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`;
}

function safeSerialize(data: unknown): string | undefined {
  if (data === undefined || data === null || data === '') return undefined;
  if (typeof data === 'string') return data.slice(0, 1200);
  if (data instanceof Error) {
    return `${data.name}: ${data.message}`;
  }
  try {
    const json = JSON.stringify(data, (_key, value) => {
      if (typeof value === 'string' && value.length > 300) {
        return `${value.slice(0, 300)}...(${value.length} chars)`;
      }
      return value;
    });
    return json.length > 1200 ? `${json.slice(0, 1200)}...` : json;
  } catch {
    return String(data).slice(0, 600);
  }
}

function notify() {
  for (const listener of listeners) {
    try {
      listener();
    } catch {
      // Ignore subscriber errors
    }
  }
}

export function installGlobalErrorLogHooks(): void {
  if (globalHooksInstalled || typeof window === 'undefined') return;
  globalHooksInstalled = true;

  window.addEventListener('error', (event) => {
    pushDebugLog('error', 'window', event.message || 'Uncaught error', {
      filename: event.filename,
      lineno: event.lineno,
      colno: event.colno,
    });
  });

  window.addEventListener('unhandledrejection', (event) => {
    const reason = event.reason instanceof Error ? event.reason.message : String(event.reason);
    pushDebugLog('error', 'promise', `Unhandled rejection: ${reason}`);
  });

  pushDebugLog('info', 'app', 'Debug logger initialized', {
    version: APP_VERSION,
    buildDate: BUILD_DATE,
    href: window.location.href,
    baseURI: document.baseURI,
    online: typeof navigator !== 'undefined' ? navigator.onLine : true,
  });
}

export function setDebugTransport(transport: string): void {
  activeTransport = transport;
  notify();
}

export function getDebugTransport(): string {
  return activeTransport;
}

export function pushDebugLog(
  level: DebugLogLevel,
  source: string,
  message: string,
  data?: unknown,
): void {
  const ts = Date.now();
  const entry: DebugLogEntry = {
    id: nextId++,
    ts,
    timeStr: formatTime(ts),
    level,
    source,
    message,
    details: safeSerialize(data),
  };

  entries = [...entries.slice(-(MAX_LOG_ENTRIES - 1)), entry];
  notify();
}

export function getDebugLogs(): readonly DebugLogEntry[] {
  return entries;
}

export function clearDebugLogs(): void {
  entries = [];
  pushDebugLog('info', 'logs', 'Журнал очищен');
}

export function subscribeDebugLogs(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function formatDebugLogsText(): string {
  const now = new Date();
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : 'unknown';
  const href = typeof window !== 'undefined' ? window.location.href : 'unknown';
  const online = typeof navigator !== 'undefined' ? String(navigator.onLine) : 'unknown';

  const header = [
    `=== PromptDJ Diagnostic Logs ===`,
    `Version: ${APP_VERSION}`,
    `Build Date: ${BUILD_DATE}`,
    `Current Date: ${now.toLocaleString('ru-RU')} (${now.toISOString()})`,
    `Transport: ${activeTransport}`,
    `Online: ${online}`,
    `URL: ${href}`,
    `UserAgent: ${ua}`,
    `Entries: ${entries.length}`,
    `================================`,
  ].join('\n');

  const lines = entries.map((e) => {
    const base = `[${e.timeStr}] [${e.level.toUpperCase()}] [${e.source}] ${e.message}`;
    return e.details ? `${base} | ${e.details}` : base;
  });

  return `${header}\n${lines.join('\n')}`;
}
