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
  /** Capture page lifecycle (`visibilitychange`, `freeze`, `resume`, `pagehide`, `online`, `offline`). */
  captureLifecycle?: boolean;
  /** Optional filter or transformer applied before queueing an entry. Return `null` to drop it. */
  filter?: (entry: DiagLogEntry) => DiagLogEntry | null;
  /** Delay before flushing non-urgent queued entries to the native plugin. */
  flushMs?: number;
  /** Suppress identical `(level, scope, message)` entries within this window. */
  dedupMs?: number;
  /** Number of distinct recent lines tracked for deduplication (prevents A/B error loops). */
  recentKeys?: number;
  /** Maximum entries kept per window. */
  maxPerWindow?: number;
  /** Window duration in ms for `maxPerWindow`. */
  windowMs?: number;
  /** Backoff intervals in ms between suppression summary lines during sustained storms. */
  summaryBackoffMs?: number[];
};

const MAX_MESSAGE_CHARS = 1800;
const MAX_BATCH_SIZE = 64;
const ACTIVE_KEY = Symbol.for('@3pino/app-kit-web:diag-capture-uninstall');

/**
 * JSON parse errors quote the text being parsed (settings, user data). Masks that quote:
 * V8 `Unexpected token 'x', "…" is not valid JSON`, WebKit `JSON Parse error: Unexpected identifier "…"`.
 * Run it before truncating: a cut message loses the part that identifies it. It has to stay linear
 * because it sees whole console arguments.
 */
function maskJsonSnippet(text: string): string {
  let out = text;
  const end = out.lastIndexOf('is not valid JSON');
  if (end >= 0) {
    const start = out.indexOf('"');
    if (start >= 0 && start < end) out = `${out.slice(0, start)}"…" ${out.slice(end)}`;
  }
  // WebKit ends the message with the quoted input, so drop everything from the quote.
  const webkit = /JSON Parse error: (?:Unexpected identifier|Unexpected string|Unrecognized token) ["']/.exec(out);
  if (webkit) out = `${out.slice(0, webkit.index + webkit[0].length - 1)}"…"`;
  return out;
}

function formatArg(arg: unknown): string {
  if (typeof arg === 'string') return arg;
  if (arg instanceof Error) {
    // Keep only lines ending in `line:column` (V8 `at …`, WebKit `fn@…`). V8 repeats the message above
    // the frames, and it can be multi-line or differ from `message`.
    const frames = (typeof arg.stack === 'string' ? arg.stack.replace(arg.message, '') : '')
      .split('\n')
      .filter((line) => /:\d+:\d+\)?\s*$/.test(line))
      .slice(0, 3);
    const stack = frames.length > 0 ? ` | ${maskJsonSnippet(frames.join(' '))}` : '';
    return `${arg.name}: ${maskJsonSnippet(arg.message)}${stack}`;
  }
  if (arg === null || arg === undefined) return String(arg);
  if (typeof arg === 'number' || typeof arg === 'boolean' || typeof arg === 'bigint') return String(arg);
  try {
    return JSON.stringify(arg);
  } catch {
    return Object.prototype.toString.call(arg);
  }
}

function formatArgs(args: unknown[]): string {
  return maskJsonSnippet(args.map(formatArg).join(' ')).replace(/\s+/g, ' ').trim().slice(0, MAX_MESSAGE_CHARS);
}

/**
 * Installs WebView diagnostic log capture while preserving original `console` behavior
 * and guarding against recursive self-logging, heavy JSON serialization during error storms,
 * and lost logs before exit/backgrounding.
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
  const dedupMs = opts.dedupMs ?? 10_000;
  const recentKeys = Math.max(1, opts.recentKeys ?? 8);
  const maxPerWindow = opts.maxPerWindow ?? 40;
  const windowMs = opts.windowMs ?? 10_000;
  const summaryBackoffMs =
    opts.summaryBackoffMs && opts.summaryBackoffMs.length > 0 ? opts.summaryBackoffMs : [10_000, 60_000, 600_000];
  const writeBatch =
    opts.writeBatch ?? ((entries: DiagLogEntry[]) => (isTauri() ? diagBackend.writeBatch(entries) : Promise.resolve()));

  let uninstalled = false;
  let inCapture = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const queue: DiagLogEntry[] = [];
  const recent: Array<{ key: string; at: number }> = [];
  let windowStart = Date.now();
  let windowCount = 0;
  let suppressed = 0;
  let lastSummaryAt = 0;
  let backoffStep = 0;

  const currentBackoff = (): number => summaryBackoffMs[Math.min(backoffStep, summaryBackoffMs.length - 1)]!;

  const takeDueSummary = (now: number, force: boolean): number => {
    if (suppressed === 0) return 0;
    if (!force && lastSummaryAt !== 0 && now - lastSummaryAt < currentBackoff()) {
      return 0;
    }
    const count = suppressed;
    suppressed = 0;
    lastSummaryAt = now;
    if (backoffStep + 1 < summaryBackoffMs.length) {
      backoffStep++;
    }
    return count;
  };

  const resetWindowIfElapsed = (now: number): void => {
    if (now - windowStart >= windowMs) {
      windowStart = now;
      windowCount = 0;
      if (suppressed === 0 && lastSummaryAt !== 0 && now - lastSummaryAt >= currentBackoff()) {
        backoffStep = 0;
        lastSummaryAt = 0;
      }
    }
  };

  const flush = (forceSummary = false): void => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    const now = Date.now();
    const summaryCount = takeDueSummary(now, forceSummary);
    if (queue.length === 0 && summaryCount === 0) return;

    const batch: DiagLogEntry[] = [];
    if (summaryCount > 0) {
      batch.push({
        level: 'warn',
        scope: 'ui',
        message: `suppressed ${summaryCount} repeated or excessive log lines`,
      });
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
    timer = setTimeout(() => flush(false), flushMs);
  };

  const canAcceptWindow = (now: number): boolean => {
    resetWindowIfElapsed(now);
    if (windowCount >= maxPerWindow) {
      suppressed++;
      scheduleFlush();
      return false;
    }
    return true;
  };

  const enqueue = (raw: DiagLogEntry, immediate = false): void => {
    if (uninstalled || inCapture) return;
    inCapture = true;
    try {
      const now = Date.now();
      resetWindowIfElapsed(now);
      const entry = opts.filter ? opts.filter(raw) : raw;
      if (!entry) return;

      const message = maskJsonSnippet(entry.message).replace(/[\r\n]+/g, ' ').slice(0, MAX_MESSAGE_CHARS);
      const key = `${entry.level}|${entry.scope}|${message}`;

      while (recent.length > 0 && now - recent[0]!.at >= dedupMs) {
        recent.shift();
      }
      const existingIdx = recent.findIndex((r) => r.key === key);
      if (existingIdx >= 0) {
        // Refresh last-seen timestamp and move to back so continuous duplicates stay
        // suppressed instead of emitting one body line every dedupMs.
        const [entryRef] = recent.splice(existingIdx, 1);
        entryRef!.at = now;
        recent.push(entryRef!);
        suppressed++;
        if (immediate) flush(false);
        else scheduleFlush();
        return;
      }
      if (windowCount >= maxPerWindow) {
        suppressed++;
        if (immediate) flush(false);
        else scheduleFlush();
        return;
      }

      const summaryCount = takeDueSummary(now, false);
      if (summaryCount > 0) {
        queue.push({
          level: 'warn',
          scope: 'ui',
          message: `suppressed ${summaryCount} repeated or excessive log lines`,
        });
      }

      recent.push({ key, at: now });
      if (recent.length > recentKeys) recent.shift();
      windowCount++;
      queue.push({ level: entry.level, scope: entry.scope, message });
      if (queue.length >= MAX_BATCH_SIZE || immediate) {
        flush(false);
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
        // Check window rate limit BEFORE expensive JSON.stringify of large objects.
        if (!inCapture && canAcceptWindow(Date.now())) {
          const message = formatArgs(args);
          if (message) enqueue({ level, scope: 'console', message }, level === 'error');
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
      let msg: string;
      if (mode === 'allowlist') {
        msg = `script-error line=${event.lineno || 0}`;
      } else {
        const loc = event.filename ? ` (${event.filename}:${event.lineno || 0}:${event.colno || 0})` : '';
        const detail =
          event.error instanceof Error ? formatArg(event.error) : event.message || 'script-error';
        msg = `${detail}${loc}`;
      }
      enqueue({ level: 'error', scope: 'ui', message: msg }, true);
    };
    const onRejection = (event: PromiseRejectionEvent): void => {
      const msg =
        mode === 'allowlist'
          ? 'unhandled-rejection'
          : `unhandled rejection: ${formatArg(event.reason)}`;
      enqueue({ level: 'error', scope: 'ui', message: msg }, true);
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
        const hidden = document.visibilityState === 'hidden';
        enqueue({ level: 'info', scope: 'lifecycle', message: `visibility=${document.visibilityState}` }, hidden);
      }
    };
    const onFreeze = (): void => enqueue({ level: 'info', scope: 'lifecycle', message: 'freeze' }, true);
    const onResume = (): void => enqueue({ level: 'info', scope: 'lifecycle', message: 'resume' });
    const onPageHide = (event: PageTransitionEvent): void => {
      enqueue({ level: 'info', scope: 'lifecycle', message: `pagehide persisted=${event.persisted}` }, true);
      flush(true);
    };
    const onOnline = (): void => enqueue({ level: 'info', scope: 'lifecycle', message: 'online' });
    const onOffline = (): void => enqueue({ level: 'warn', scope: 'lifecycle', message: 'offline' });
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibility);
      document.addEventListener('freeze', onFreeze);
      document.addEventListener('resume', onResume);
    }
    window.addEventListener('pagehide', onPageHide);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    restorers.push(() => {
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibility);
        document.removeEventListener('freeze', onFreeze);
        document.removeEventListener('resume', onResume);
      }
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    });
  }

  const uninstall = (): void => {
    if (uninstalled) return;
    flush(true);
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
