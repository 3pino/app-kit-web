import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CONFIG_CHANGED_EVENT,
  CONFIG_ERROR_EVENT,
  createDebouncedWriter,
  importLegacyConfigOnce,
  subscribeConfigFile,
  type ConfigEventSource,
  type LegacyValuePort,
} from './configFile';

function createFakeEvents(): ConfigEventSource & {
  emit<P>(event: string, payload: P): void;
} {
  const listeners = new Map<string, Set<(payload: unknown) => void>>();
  return {
    async listen<P>(event: string, handler: (payload: P) => void) {
      let set = listeners.get(event);
      if (!set) {
        set = new Set();
        listeners.set(event, set);
      }
      const wrapped = handler as (payload: unknown) => void;
      set.add(wrapped);
      return () => {
        set?.delete(wrapped);
      };
    },
    emit<P>(event: string, payload: P) {
      for (const fn of listeners.get(event) ?? []) {
        fn(payload);
      }
    },
  };
}

function createFakeLegacy(initial: Record<string, string> = {}): LegacyValuePort & {
  data: Map<string, string>;
} {
  const data = new Map(Object.entries(initial));
  return {
    data,
    get: (key) => data.get(key) ?? null,
    set: (key, value) => {
      if (value === null) data.delete(key);
      else data.set(key, value);
    },
  };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('subscribeConfigFile', () => {
  it('filters by path, skips stale revisions, delivers errors, and unsubscribes', async () => {
    const events = createFakeEvents();
    const changes: Array<{ v: number; rev: number }> = [];
    const errors: string[] = [];

    const stop = await subscribeConfigFile<{ v: number }>({
      path: 'C:\\Users\\a\\.3pino-works\\offsave\\settings.jsonc',
      events,
      onChange: (value, payload) => changes.push({ v: value.v, rev: payload.revision }),
      onError: (msg) => errors.push(msg),
    });

    // Different file is ignored.
    events.emit(CONFIG_CHANGED_EVENT, {
      path: 'C:/Users/a/.3pino-works/other/settings.jsonc',
      value: { v: 99 },
      revision: 1,
    });
    // Matching file with normalized slash separator is delivered.
    events.emit(CONFIG_CHANGED_EVENT, {
      path: 'C:/Users/a/.3pino-works/offsave/settings.jsonc',
      value: { v: 2 },
      revision: 2,
    });
    // Stale revision is ignored.
    events.emit(CONFIG_CHANGED_EVENT, {
      path: 'C:\\Users\\a\\.3pino-works\\offsave\\settings.jsonc',
      value: { v: 1 },
      revision: 1,
    });
    // Error for matching file is delivered.
    events.emit(CONFIG_ERROR_EVENT, {
      path: 'C:/Users/a/.3pino-works/offsave/settings.jsonc',
      message: 'syntax error',
    });

    stop();
    events.emit(CONFIG_CHANGED_EVENT, {
      path: 'C:/Users/a/.3pino-works/offsave/settings.jsonc',
      value: { v: 3 },
      revision: 3,
    });

    expect(changes).toEqual([{ v: 2, rev: 2 }]);
    expect(errors).toEqual(['syntax error']);
  });
});

describe('createDebouncedWriter', () => {
  it('coalesces rapid writes and serializes overlapping flushes', async () => {
    vi.useFakeTimers();
    const written: string[] = [];
    const writer = createDebouncedWriter<string>({
      delayMs: 150,
      write: async (val) => {
        written.push(val);
      },
      onError: () => undefined,
    });

    writer.schedule('a');
    writer.schedule('b');
    writer.schedule('c');
    expect(writer.pending()).toBe(true);

    await vi.advanceTimersByTimeAsync(149);
    expect(written).toEqual([]);

    await vi.advanceTimersByTimeAsync(1);
    expect(writer.pending()).toBe(false);
    expect(written).toEqual(['c']);

    writer.schedule('d');
    writer.cancel();
    expect(writer.pending()).toBe(false);
    await vi.advanceTimersByTimeAsync(300);
    expect(written).toEqual(['c']);

    writer.schedule('e');
    await writer.flush();
    expect(written).toEqual(['c', 'e']);
  });

  it('merges queued partial updates so earlier keys are not dropped', async () => {
    vi.useFakeTimers();
    const written: Array<Record<string, unknown>> = [];
    const writer = createDebouncedWriter<Record<string, unknown>>({
      delayMs: 100,
      merge: (pending, incoming) => ({ ...pending, ...incoming }),
      write: async (val) => {
        written.push(val);
      },
      onError: () => undefined,
    });

    writer.schedule({ theme: 'dark' });
    writer.schedule({ fontSize: 16 });
    await vi.advanceTimersByTimeAsync(100);
    expect(written).toEqual([{ theme: 'dark', fontSize: 16 }]);
  });

  it('reports background errors without blocking later writes', async () => {
    vi.useFakeTimers();
    const errors: unknown[] = [];
    const written: string[] = [];
    let attempt = 0;
    const writer = createDebouncedWriter<string>({
      delayMs: 50,
      write: async (val) => {
        attempt += 1;
        if (attempt === 1) throw new Error('disk full');
        written.push(val);
      },
      onError: (err) => errors.push(err),
    });

    writer.schedule('first');
    await vi.advanceTimersByTimeAsync(50);
    expect(errors).toHaveLength(1);

    writer.schedule('second');
    await writer.flush();
    expect(written).toEqual(['second']);
  });
});

describe('importLegacyConfigOnce', () => {
  it('keeps existing file values and tombstones without overwriting', async () => {
    const legacy = createFakeLegacy({ 'offsave.usagePrefs': '{"compact":true}' });
    const write = vi.fn(async () => undefined);

    const existing = await importLegacyConfigOnce({
      legacyKey: 'offsave.usagePrefs',
      legacy,
      read: async () => ({ kind: 'value', value: { compact: false } }),
      write,
      parse: (raw) => JSON.parse(raw),
    });
    expect(existing).toEqual({ status: 'kept-file', value: { compact: false } });
    expect(write).not.toHaveBeenCalled();
    expect(legacy.get('offsave.usagePrefs.__migrated')).toBe('1');

    // Once kept-file marked completion, deleting the file later must not re-import.
    const afterDelete = await importLegacyConfigOnce({
      legacyKey: 'offsave.usagePrefs',
      legacy,
      read: async () => ({ kind: 'absent' }),
      write,
      parse: (raw) => JSON.parse(raw),
    });
    expect(afterDelete).toEqual({ status: 'already-imported' });
    expect(write).not.toHaveBeenCalled();

    const legacy2 = createFakeLegacy({ 'offsave.usagePrefs': '{"compact":true}' });
    const tombstone = await importLegacyConfigOnce({
      legacyKey: 'offsave.usagePrefs',
      legacy: legacy2,
      read: async () => ({ kind: 'tombstone' }),
      write,
      parse: (raw) => JSON.parse(raw),
    });
    expect(tombstone).toEqual({ status: 'kept-tombstone' });
    expect(write).not.toHaveBeenCalled();
    expect(legacy2.get('offsave.usagePrefs')).toBe('{"compact":true}');
    expect(legacy2.get('offsave.usagePrefs.__migrated')).toBe('1');
  });

  it('imports once, keeps legacy by default, and clears only when requested', async () => {
    const legacy = createFakeLegacy({ 'offsave.usagePrefs': '{"compact":true}' });
    const saved: Array<{ compact: boolean }> = [];

    const first = await importLegacyConfigOnce({
      legacyKey: 'offsave.usagePrefs',
      legacy,
      read: async () => ({ kind: 'absent' }),
      write: async (v: { compact: boolean }) => {
        saved.push(v);
      },
      parse: (raw) => JSON.parse(raw),
    });
    expect(first).toEqual({ status: 'imported', value: { compact: true } });
    expect(saved).toEqual([{ compact: true }]);
    expect(legacy.get('offsave.usagePrefs')).toBe('{"compact":true}');

    const legacy2 = createFakeLegacy({ 'offsave.usagePrefs': '{"compact":true}' });
    const cleared = await importLegacyConfigOnce({
      legacyKey: 'offsave.usagePrefs',
      legacy: legacy2,
      keepLegacy: false,
      read: async () => ({ kind: 'absent' }),
      write: async () => undefined,
      parse: (raw) => JSON.parse(raw),
    });
    expect(cleared).toEqual({ status: 'imported', value: { compact: true } });
    expect(legacy2.get('offsave.usagePrefs')).toBeNull();
  });

  it('leaves legacy intact when write fails or raw data is invalid', async () => {
    const legacy = createFakeLegacy({ 'offsave.usagePrefs': '{"compact":true}' });
    await expect(
      importLegacyConfigOnce({
        legacyKey: 'offsave.usagePrefs',
        legacy,
        read: async () => ({ kind: 'absent' }),
        write: async () => {
          throw new Error('permission denied');
        },
        parse: (raw) => JSON.parse(raw),
      }),
    ).rejects.toThrow('permission denied');
    expect(legacy.get('offsave.usagePrefs')).toBe('{"compact":true}');
    expect(legacy.get('offsave.usagePrefs.__migrated')).toBeNull();

    await expect(
      importLegacyConfigOnce({
        legacyKey: 'offsave.usagePrefs',
        legacy,
        read: async () => {
          throw new Error('corrupt file');
        },
        write: async () => undefined,
        parse: (raw) => JSON.parse(raw),
      }),
    ).rejects.toThrow('corrupt file');
    expect(legacy.get('offsave.usagePrefs.__migrated')).toBeNull();

    const empty = await importLegacyConfigOnce({
      legacyKey: 'offsave.usagePrefs',
      legacy,
      read: async () => ({ kind: 'absent' }),
      write: async () => undefined,
      parse: () => undefined,
    });
    expect(empty).toEqual({ status: 'empty' });
  });

  it('does not re-import after file is deleted following initial import', async () => {
    const legacy = createFakeLegacy({ 'offsave.session': '{"token":"old"}' });
    let fileExists = false;
    let fileValue: { token: string } | null = null;

    const first = await importLegacyConfigOnce({
      legacyKey: 'offsave.session',
      legacy,
      read: async () =>
        fileExists && fileValue
          ? { kind: 'value', value: fileValue }
          : { kind: 'absent' },
      write: async (v: { token: string }) => {
        fileExists = true;
        fileValue = v;
      },
      parse: (raw) => JSON.parse(raw),
    });
    expect(first).toEqual({ status: 'imported', value: { token: 'old' } });

    // User logs out and deletes secrets/session.json while legacy localStorage key remains.
    fileExists = false;
    fileValue = null;

    const second = await importLegacyConfigOnce({
      legacyKey: 'offsave.session',
      legacy,
      read: async () =>
        fileExists && fileValue
          ? { kind: 'value', value: fileValue }
          : { kind: 'absent' },
      write: async (v: { token: string }) => {
        fileExists = true;
        fileValue = v;
      },
      parse: (raw) => JSON.parse(raw),
    });
    expect(second).toEqual({ status: 'already-imported' });
    expect(fileExists).toBe(false);
    expect(fileValue).toBeNull();
  });
});
