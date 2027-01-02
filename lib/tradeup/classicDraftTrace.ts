/**
 * Persistent Classic draft diagnostics.
 * Survives reloads in this tab so a rolled-back pick can be traced to its cause.
 */

const KEY = 'oneb_classic_draft_log_v1';
const LIMIT = 800;

export type ClassicDraftLogEntry = {
  t: number;
  event: string;
  detail?: Record<string, unknown>;
};

function readLog(): ClassicDraftLogEntry[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = sessionStorage.getItem(KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeLog(entries: ClassicDraftLogEntry[]): void {
  if (typeof window === 'undefined') return;
  try {
    sessionStorage.setItem(KEY, JSON.stringify(entries.slice(-LIMIT)));
  } catch {
    /* private mode */
  }
  (window as Window & { __classicDraftLog?: ClassicDraftLogEntry[] }).__classicDraftLog = entries.slice(-LIMIT);
}

export function logClassicDraft(event: string, detail?: Record<string, unknown>): void {
  const entry: ClassicDraftLogEntry = { t: Date.now(), event, detail };
  const next = [...readLog(), entry].slice(-LIMIT);
  writeLog(next);
  if (typeof console !== 'undefined' && process.env.NODE_ENV === 'development') {
    console.info('[classic-draft]', event, detail ?? '');
  }
}

export function readClassicDraftLog(): ClassicDraftLogEntry[] {
  return readLog();
}
