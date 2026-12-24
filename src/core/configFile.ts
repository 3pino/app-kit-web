/**
 * Helpers for file-backed app configuration (paired with `tauri-kit::config_watch` on desktop):
 * - Subscribe to external edit / error events (`works-config-changed` / `works-config-error`).
 * - Debounce and serialize app writes so rapid UI changes coalesce into a single disk write.
 * - One-time import from `localStorage` with tombstone semantics so cleared or edited files are
 *   never overwritten by stale `localStorage` entries.
 */
import { getItem, setItem } from './storage';

/** Matches `tauri_kit::config_watch::EVENT_CONFIG_CHANGED`. */
export const CONFIG_CHANGED_EVENT = 'works-config-changed';

/** Matches `tauri_kit::config_watch::EVENT_CONFIG_ERROR`. */
export const CONFIG_ERROR_EVENT = 'works-config-error';

export type ConfigChangedPayload<T = unknown> = {
  path: string;
  value: T;
  revision: number;
};

export type ConfigErrorPayload = {
  path: string;
  message: string;
};

/** Injectable event subscription port (defaults to lazy `@tauri-apps/api/event`). */
export type ConfigEventSource = {
  listen<P>(event: string, handler: (payload: P) => void): Promise<() => void>;
};

/** Injectable legacy `localStorage` port (defaults to `core/storage`). */
export type LegacyValuePort = {
  get(key: string): string | null;
  set(key: string, value: string | null): void;
};

const defaultLegacyPort: LegacyValuePort = {
  get: (key) => getItem(key),
  set: (key, value) => setItem(key, value),
};

async function defaultEventSource(): Promise<ConfigEventSource> {
  const { listen } = await import('@tauri-apps/api/event');
  return {
    listen: <P>(event: string, handler: (payload: P) => void) =>
      listen<P>(event, (ev) => handler(ev.payload)),
  };
}

function normalizePathForMatch(path: string): string {
  return path.replace(/\\/g, '/');
}

export type SubscribeConfigOptions<T> = {
  /** Target file path to match against event payloads. */
  path: string;
  onChange: (value: T, payload: ConfigChangedPayload<T>) => void;
  onError?: (message: string, payload: ConfigErrorPayload) => void;
  /** Injectable listener for tests or non-Tauri hosts. */
  events?: ConfigEventSource;
};

/**
 * Subscribes to external changes and parse/read errors for a single config file.
 * Out-of-order stale revisions are ignored. Returns an unsubscribe function.
 */
export async function subscribeConfigFile<T>(
  options: SubscribeConfigOptions<T>,
): Promise<() => void> {
  const source = options.events ?? (await defaultEventSource());
  const target = normalizePathForMatch(options.path);
  let active = true;
  let lastRevision = 0;

  const unlistenChanged = await source.listen<ConfigChangedPayload<T>>(
    CONFIG_CHANGED_EVENT,
    (payload) => {
      if (!active || normalizePathForMatch(payload.path) !== target) return;
      if (payload.revision <= lastRevision) return;
      lastRevision = payload.revision;
      options.onChange(payload.value, payload);
    },
  );

  let unlistenError: (() => void) | undefined;
  if (options.onError) {
    const onError = options.onError;
    unlistenError = await source.listen<ConfigErrorPayload>(
      CONFIG_ERROR_EVENT,
      (payload) => {
        if (!active || normalizePathForMatch(payload.path) !== target) return;
        onError(payload.message, payload);
      },
    );
  }

  return () => {
    if (!active) return;
    active = false;
    unlistenChanged();
    unlistenError?.();
  };
}

export type DebouncedWriterOptions<T> = {
  /** Writes the latest value to disk (serialized so overlapping writes never race). */
  write: (value: T) => Promise<void>;
  /** Coalescing delay in milliseconds (default 200 ms). */
  delayMs?: number;
  /** Called when a scheduled (background) write rejects. */
  onError?: (error: unknown) => void;
};

export type DebouncedWriter<T> = {
  /** Queues a value to be written after `delayMs`, replacing any queued value. */
  schedule(value: T): void;
  /** Immediately writes any queued value and waits for all in-flight writes to settle. */
  flush(): Promise<void>;
  /** Cancels a queued write that has not started yet. */
  cancel(): void;
  /** True when a value is waiting for the debounce timer to fire. */
  pending(): boolean;
};

/**
 * Coalesces rapid self-writes and serializes them so out-of-order writes cannot overwrite
 * newer settings.
 */
export function createDebouncedWriter<T>(
  options: DebouncedWriterOptions<T>,
): DebouncedWriter<T> {
  const delayMs = options.delayMs ?? 200;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let hasQueued = false;
  let queuedValue: T;
  let chain: Promise<void> = Promise.resolve();

  function clearTimer(): void {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  }

  function runWrite(value: T): Promise<void> {
    const next = chain.catch(() => undefined).then(() => options.write(value));
    chain = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  function flush(): Promise<void> {
    clearTimer();
    if (!hasQueued) {
      return chain;
    }
    hasQueued = false;
    const value = queuedValue;
    return runWrite(value);
  }

  return {
    schedule(value: T) {
      queuedValue = value;
      hasQueued = true;
      clearTimer();
      timer = setTimeout(() => {
        timer = null;
        void flush().catch((err) => {
          options.onError?.(err);
        });
      }, delayMs);
    },
    flush,
    cancel() {
      clearTimer();
      hasQueued = false;
    },
    pending() {
      return hasQueued;
    },
  };
}

/**
 * State of a config file before one-time `localStorage` import:
 * - `absent`: file/field does not exist yet (eligible for import).
 * - `tombstone`: explicitly cleared in the file (must NOT re-import from `localStorage`).
 * - `value`: already present in the file (must NOT be overwritten).
 */
export type LegacyImportState<T> =
  | { kind: 'absent' }
  | { kind: 'tombstone' }
  | { kind: 'value'; value: T };

export type LegacyImportResult<T> =
  | { status: 'kept-file'; value: T }
  | { status: 'kept-tombstone' }
  | { status: 'imported'; value: T }
  | { status: 'empty' };

export type LegacyImportOptions<T> = {
  /** Key in `localStorage` holding the old setting. */
  legacyKey: string;
  /** Reads the authoritative file state (absent / tombstone / value). */
  read: () => Promise<LegacyImportState<T>>;
  /** Persists the imported value to the file (must throw on failure). */
  write: (value: T) => Promise<void>;
  /** Parses the raw `localStorage` string; return `undefined` to skip invalid/empty data. */
  parse: (raw: string) => T | undefined;
  /** Injectable `localStorage` port (defaults to `core/storage`). */
  legacy?: LegacyValuePort;
  /**
   * Keeps the legacy `localStorage` entry after a successful import (default `true`, matching
   * the no-automatic-deletion migration policy). Set to `false` to clear after verified write.
   */
  keepLegacy?: boolean;
};

/**
 * Imports a legacy `localStorage` value into a config file at most once, respecting tombstones
 * and leaving existing file contents untouched. If `write` throws, `localStorage` is untouched.
 */
export async function importLegacyConfigOnce<T>(
  options: LegacyImportOptions<T>,
): Promise<LegacyImportResult<T>> {
  const current = await options.read();
  if (current.kind === 'value') {
    return { status: 'kept-file', value: current.value };
  }
  if (current.kind === 'tombstone') {
    return { status: 'kept-tombstone' };
  }

  const legacy = options.legacy ?? defaultLegacyPort;
  let raw: string | null = null;
  try {
    raw = legacy.get(options.legacyKey);
  } catch {
    return { status: 'empty' };
  }
  if (raw === null) {
    return { status: 'empty' };
  }

  const parsed = options.parse(raw);
  if (parsed === undefined) {
    return { status: 'empty' };
  }

  await options.write(parsed);
  if (options.keepLegacy === false) {
    try {
      legacy.set(options.legacyKey, null);
    } catch {
      // File write succeeded; failing to clear the old backup must not fail the import.
    }
  }
  return { status: 'imported', value: parsed };
}
