import { isTauri } from '../core/platform';
import { diagBackend } from './client';
import type { DiagLevel, DiagLogEntry } from './types';

export type DiagCaptureOptions = {
  /** Destination writer (defaults to `diagBackend.writeBatch` when running inside Tauri). */
  writeBatch?: (entries: DiagLogEntry[]) => Promise<void>;
  /** `'full'` captures console/error text; `'allowlist'` disables free-form error messages. */
  mode?: 'full' | 'allowlist';
  /** Capture `console.info`, `console.warn`, `console.error` without altering their behavior. */
  captureConsole?: boolean;
  /** Also capture `console.log` as `info` when `captureConsole` is enabled. */
  includeConsoleLog?: boolean;
  /** Capture `window` `error` and `unhandledrejection` events. */
  captureErrors?: boolean;
  /** Capture page lifecycle and online/offline transitions. */
  captureLifecycle?: boolean;
  /** Optional filter or transformer applied before queueing an entry. Return `null` to drop it. */
  filter?: (entry: DiagLogEntry) => DiagLogEntry | null;
  /** Delay before flushing queued entries to the native plugin. */
  flushMs?: number;
  /** Suppress identical `(level, scope, message)` entries within this window. */
  dedupMs?: number;
  /** Maximum entries kept per flush window. */
  maxPerWindow?: number;
  /** Window duration in ms for `maxPerWindow`. */
  windowMs?: number;
};

const MAX_MESSAGE_CHARS = 1800;
const MAX_BATCH_SIZE = 64;
const ACTIVE_KEY = Symbol.for('@3pino/app-kit-web:diag-capture-uninstall');

function formatArg(arg: unknown): string {
  if (typeof arg === 'string') return arg;
  if (arg instanceof Error) return `${arg.name}: ${arg.message}`;
  if (arg === null || arg === undefined) return String(arg);
  if (typeof arg === 'number' || typeof arg === 'boolean' || typeof arg === 'bigint') return String(arg);
  try {
    return JSON.stringify(arg);
  } catch {
    return Object.prototype.toString.call(arg);
  }
}

function formatArgs(args: unknown[]): string {
  return args.map(formatArg).join(' ').replace(/\s+/g, ' ').trim().slice(0, MAX_MESSAGE_CHARS);
}

/**
 * Installs WebView diagnostic log capture while preserving original `console` behavior
 * and guarding against recursive self-logging and error-storm flooding.
 *
 * Calling `installDiagCapture()` again cleanly replaces the previous installation.
 * Returns an `uninstall()` function.
 */
export function installDiagCapture(opts: DiagCaptureOptions = {}): () => void {
  const g = globalThis as unknown as Record<symbol, (() => void) | undefined>;
  if (typeof g[ACTIVE_KEY] === 'function') {
    g[ACTIVE_KEY]!();
  }

  const mode = opts.mode ?? 'full';
  const captureConsole = opts.captureConsole ?? mode === 'full';
  const includeConsoleLog = opts.includeConsoleLog ?? false;
  const captureErrors = opts.captureErrors ?? true;
  const captureLifecycle = opts.captureLifecycle ?? true;
  const flushMs = opts.flushMs ?? 400;
  const dedupMs = opts.dedupMs ?? 2000;
  const maxPerWindow = opts.maxPerWindow ?? 40;
  const windowMs = opts.windowMs ?? 10_000;
  const writeBatch = opts.writeBatch ?? ((entries: DiagLogEntry[]) => (isTauri() ? diagBackend.writeBatch(entries) : Promise.resolve()));

  let uninstalled = false;
  let inCapture = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let queue: DiagLogEntry[] = [];
  let windowStart = Date.now();
  let windowCount = 0;
  let lastKey = '';
  let lastSeenAt = 0;
  let suppressed = 0;

  const flush = (): void => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    if (queue.length === 0 && suppressed === 0) return;
    const batch: DiagLogEntry[] = [];
    if (suppressed > 0) {
      batch.push({
        level: 'warn',
        scope: 'ui',
        message: `suppressed ${suppressed} repeated or excessive log lines`,
      });
      suppressed = 0;
    }
    batch.push(...queue.splice(0, MAX_BATCH_SIZE));
    if (queue.length > 0) {
      scheduleFlush();
    }
    // Never invoke console.* or rethrow if sending diagnostic logs fails, and guard
    // synchronous re-entry when the writer itself logs during flush.
    const prev = inCapture;
    inCapture = true;
    try {
      void writeBatch(batch).catch(() => {});
    } catch {
      // Ignore synchronously thrown errors from the writer.
    } finally {
      inCapture = prev;
    }
  };

  const scheduleFlush = (): void => {
    if (timer !== null || uninstalled) return;
    timer = setTimeout(flush, flushMs);
  };

  const enqueue = (raw: DiagLogEntry, immediate = false): void => {
    if (uninstalled || inCapture) return;
    inCapture = true;
    try {
      const entry = opts.filter ? opts.filter(raw) : raw;
      if (!entry) return;
      const now = Date.now();
      if (now - windowStart >= windowMs) {
        windowStart = now;
        windowCount = 0;
      }
      const message = entry.message.replace(/[\r\n]+/g, ' ').slice(0, MAX_MESSAGE_CHARS);
      const key = `${entry.level}|${entry.scope}|${message}`;
      if (key === lastKey && now - lastSeenAt < dedupMs) {
        suppressed++;
        scheduleFlush();
        return;
      }
      if (windowCount >= maxPerWindow) {
        suppressed++;
        scheduleFlush();
        return;
      }
      if (suppressed > 0) {
        queue.push({
          level: 'warn',
          scope: 'ui',
          message: `suppressed ${suppressed} repeated or excessive log lines`,
        });
        suppressed = 0;
      }
      lastKey = key;
      lastSeenAt = now;
      windowCount++;
      queue.push({ level: entry.level, scope: entry.scope, message });
      if (queue.length >= MAX_BATCH_SIZE || immediate) {
        flush();
      } else {
        scheduleFlush();
      }
    } catch {
      // Ignore capture errors so app behavior is never affected.
    } finally {
      inCapture = false;
    }
  };

  const restorers: (() => void)[] = [];

  if (captureConsole && typeof console !== 'undefined') {
    const methods: Array<['info' | 'warn' | 'error' | 'log', DiagLevel]> = [
      ['info', 'info'],
      ['warn', 'warn'],
      ['error', 'error'],
    ];
    if (includeConsoleLog) {
      methods.push(['log', 'info']);
    }
    for (const [method, level] of methods) {
      const original = console[method];
      if (typeof original !== 'function') continue;
      const wrapped = function (this: unknown, ...args: unknown[]) {
        const result = original.apply(this, args);
        if (!inCapture) {
          const message = formatArgs(args);
          if (message) enqueue({ level, scope: 'console', message });
        }
        return result;
      };
      console[method] = wrapped as typeof original;
      restorers.push(() => {
        if (console[method] === wrapped) console[method] = original;
      });
    }
  }

  if (captureErrors && typeof window !== 'undefined') {
    const onError = (event: ErrorEvent): void => {
      const msg =
        mode === 'allowlist'
          ? `script-error line=${event.lineno || 0}`
          : event.error instanceof Error
            ? `${event.error.name}: ${event.error.message}`
            : event.message || 'script-error';
      enqueue({ level: 'error', scope: 'ui', message: msg });
    };
    const onRejection = (event: PromiseRejectionEvent): void => {
      const msg =
        mode === 'allowlist'
          ? 'unhandled-rejection'
          : event.reason instanceof Error
            ? `unhandled rejection: ${event.reason.name}: ${event.reason.message}`
            : `unhandled rejection: ${formatArg(event.reason)}`;
      enqueue({ level: 'error', scope: 'ui', message: msg });
    };
    window.addEventListener('error', onError);
    window.addEventListener('unhandledrejection', onRejection);
    restorers.push(() => {
      window.removeEventListener('error', onError);
      window.removeEventListener('unhandledrejection', onRejection);
    });
  }

  if (captureLifecycle && typeof window !== 'undefined') {
    const onVisibility = (): void => {
      if (typeof document !== 'undefined') {
        enqueue({ level: 'info', scope: 'lifecycle', message: `visibility=${document.visibilityState}` });
      }
    };
    const onPageHide = (): void => enqueue({ level: 'info', scope: 'lifecycle', message: 'pagehide' }, true);
    const onOnline = (): void => enqueue({ level: 'info', scope: 'lifecycle', message: 'online' });
    const onOffline = (): void => enqueue({ level: 'warn', scope: 'lifecycle', message: 'offline' });
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibility);
    }
    window.addEventListener('pagehide', onPageHide);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    restorers.push(() => {
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibility);
      }
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    });
  }

  const uninstall = (): void => {
    if (uninstalled) return;
    flush();
    uninstalled = true;
    for (const restore of restorers.splice(0)) {
      restore();
    }
    if (g[ACTIVE_KEY] === uninstall) {
      delete g[ACTIVE_KEY];
    }
  };

  g[ACTIVE_KEY] = uninstall;
  return uninstall;
}
