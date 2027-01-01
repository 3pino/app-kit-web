/**
 * What `3pino-works dev <app> logs` shows: the warnings and errors of this window. Held in memory only, for the
 * developer of this device. The diagnostic log (diag/capture.ts) can be sent to a server, so an app may leave messages
 * out of it; this one keeps them.
 */
import { redactText } from './devDom';

export type DevLogEntry = { time: string; level: 'warn' | 'error'; source: 'app'; text: string };
/** [dropped] counts the older entries which were not kept */
export type DevLogs = { entries: DevLogEntry[]; dropped: number };

// The whole list has to fit in one `eval` result
const MAX_ENTRIES = 200;
const MAX_TEXT = 2000;

/** The file of a script which has no path of its own: one which the app was handed to evaluate */
const NO_FILE = /^[a-z]+:\/\/[^/]+\/?$/;

const entries: DevLogEntry[] = [];
let dropped = 0;

function describe(value: unknown): string {
  if (typeof value === 'string') return value;
  if (value instanceof Error) {
    const head = `${value.name}: ${value.message}`;
    const stack = value.stack ?? '';
    // Some engines start the stack with the message, some do not
    return stack.startsWith(head) ? stack : stack ? `${head}\n${stack}` : head;
  }
  try {
    return JSON.stringify(value) ?? String(value);
  } catch {
    return String(value);
  }
}

function add(level: DevLogEntry['level'], args: unknown[]): void {
  try {
    const text = args.map(describe).join(' ');
    entries.push({
      time: new Date().toTimeString().slice(0, 8),
      level,
      source: 'app',
      text: text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT)}…` : text,
    });
    if (entries.length > MAX_ENTRIES) {
      entries.shift();
      dropped++;
    }
  } catch {
    // Keeping a log must not break what is logged
  }
}

function devLogs(): DevLogs {
  return { entries: entries.map((entry) => ({ ...entry, text: redactText(entry.text) })), dropped };
}

/** Keeps what is logged from now on. Later calls do nothing. */
export function startDevLog(): void {
  // The developer CLI reads the list by this name
  const page = window as unknown as { __3PINO_DEV_LOGS__?: () => DevLogs };
  if (page.__3PINO_DEV_LOGS__) return;
  page.__3PINO_DEV_LOGS__ = devLogs;
  for (const level of ['warn', 'error'] as const) {
    const original = console[level].bind(console);
    console[level] = (...args: unknown[]) => {
      add(level, args);
      original(...args);
    };
  }
  window.addEventListener('error', (e) => {
    // `eval` of the developer CLI parses its code as an expression first, and WebKit reports a failure of that as an
    // error of the page
    if (e.error instanceof SyntaxError && NO_FILE.test(e.filename)) return;
    add('error', ['uncaught:', e.error ?? e.message]);
  });
  window.addEventListener('unhandledrejection', (e) => add('error', ['uncaught:', e.reason]));
}
