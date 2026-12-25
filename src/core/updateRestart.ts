// The webview's side of tauri-plugin-update-restart (3pino/tauri-kit): work in progress, and what is saved before the
// app quits for an update and restored at the next start.
// The plugin keeps one set of hooks per webview and returns what was saved only once, so everything goes through here:
// an app only passes its drafts, tabs and other screen state.
import { invokeNative } from './nativeInvoke';
import { isTauri } from './platform';

/** A kind of work that quitting the app would interrupt. The plugin names each to the user */
export type WorkKind = 'call' | 'send' | 'transfer' | 'files' | 'download' | 'unsaved' | 'display';

export type HookRequest = { id: number; phase: 'save' | 'interrupt' };

export type UpdateRestartHost = {
  /** false (outside Tauri): nothing is registered */
  available(): boolean;
  invoke<T>(command: string, args?: Record<string, unknown>): Promise<T>;
  /** The channel the plugin sends its requests on */
  channel(onRequest: (request: HookRequest) => void): Promise<unknown>;
};

type Save<T> = () => T | null | undefined | Promise<T | null | undefined>;
type Restore<T> = (value: T) => unknown;

export type UpdateRestart = {
  /**
   * Registers the hooks and restores what was saved, once (`keep`, `screen`, `tabs` and `interrupt` call it). True when
   * this start brings the app back after an update
   */
  start(): Promise<boolean>;
  /** Whether a kind of work is in progress in this window */
  work(kind: WorkKind, active: boolean): void;
  /**
   * What must not be lost (drafts, unsent messages, unsaved edits): `save` returns it for as long as it is needed, or null.
   * Carried across an update, however late the next start is; storing it after the restore is the app's job. Returns the
   * remover
   */
  keep<T>(name: string, save: Save<T>, restore: Restore<T>): () => void;
  /** What is on screen (a sub-page, a panel): not restored more than 10 minutes later. Returns the remover */
  screen<T>(name: string, save: Save<T>, restore: Restore<T>): () => void;
  /** The current tab of a `TabUi`, as screen state */
  tabs<T extends string>(ui: { tab: T }): () => void;
  /** Runs after saving, before the app quits (ends a call). Returns the remover */
  interrupt(run: () => unknown): () => void;
};

// The plugin waits 5 seconds for a save: restores still running get 1 of them, then the parts get 3 to save. A part
// that takes longer is left out, not everything
const RESTORE_LIMIT_MS = 1000;
const SAVE_LIMIT_MS = 3000;
const LATE = Symbol('late');
const after = (ms: number) => new Promise<typeof LATE>((resolve) => setTimeout(() => resolve(LATE), ms));

type Kind = 'state' | 'keep';
type Part = { save: Save<unknown>; restore: Restore<unknown> };
type Answer = { restored: boolean; state: Record<string, unknown> | null; keep: Record<string, unknown> | null };

export function createUpdateRestart(host: UpdateRestartHost): UpdateRestart {
  const parts = { state: new Map<string, Part>(), keep: new Map<string, Part>() };
  // Restored values that no part has applied yet
  const pending = { state: new Map<string, unknown>(), keep: new Map<string, unknown>() };
  // The restores in progress, by name: a part added again meanwhile is not restored twice
  const applying = { state: new Map<string, Promise<void>>(), keep: new Map<string, Promise<void>>() };
  const interrupts = new Set<() => unknown>();
  let started: Promise<boolean> | undefined;

  const warn = (what: string, e: unknown) => console.warn(`update restart: ${what}`, e);

  function apply(kind: Kind, name: string): void {
    const part = parts[kind].get(name);
    if (!part || !pending[kind].has(name) || applying[kind].has(name)) return;
    const value = pending[kind].get(name);
    const run = Promise.resolve()
      .then(() => part.restore(value))
      .then(() => void pending[kind].delete(name))
      .catch((e) => warn(`cannot restore ${name}`, e))
      .finally(() => applying[kind].delete(name));
    applying[kind].set(name, run);
  }

  async function register(): Promise<boolean> {
    if (!host.available()) return false;
    try {
      const onRequest = await host.channel((request) => void answer(request));
      const saved = await host.invoke<Answer>('set_hooks', { save: true, interrupt: true, onRequest });
      for (const kind of ['state', 'keep'] as const) {
        for (const [name, value] of Object.entries(saved[kind] ?? {})) pending[kind].set(name, value);
        for (const name of parts[kind].keys()) apply(kind, name);
      }
      return saved.restored;
    } catch (e) {
      warn('not available', e);
      return false;
    }
  }

  async function collect(kind: Kind, limit: Promise<typeof LATE>): Promise<Record<string, unknown> | null> {
    // What must not be lost is saved again until a part has restored it; screen state is only what the parts show
    const out: Record<string, unknown> = kind === 'keep' ? Object.fromEntries(pending.keep) : {};
    await Promise.all(
      [...parts[kind]].map(async ([name, part]) => {
        if (applying[kind].has(name)) {
          // Being restored: what was restored stays
          if (pending[kind].has(name)) out[name] = pending[kind].get(name);
          return;
        }
        try {
          const value = await Promise.race([part.save(), limit]);
          if (value === LATE) throw new Error('did not finish in time');
          // Copied one by one, so that a value that cannot be sent leaves the others
          if (value !== null && value !== undefined) out[name] = JSON.parse(JSON.stringify(value));
        } catch (e) {
          warn(`cannot save ${name}`, e);
        }
      }),
    );
    return Object.keys(out).length > 0 ? out : null;
  }

  async function answer({ id, phase }: HookRequest): Promise<void> {
    await started;
    try {
      if (phase === 'interrupt') {
        await Promise.all([...interrupts].map(async (run) => {
          try {
            await run();
          } catch (e) {
            warn('cannot interrupt', e);
          }
        }));
        await host.invoke('finish_hook', { id });
        return;
      }
      // A save is answered after what was restored has been applied; a part still restoring then keeps what it got
      await Promise.race([Promise.all([...applying.state.values(), ...applying.keep.values()]), after(RESTORE_LIMIT_MS)]);
      const limit = after(SAVE_LIMIT_MS);
      const [state, keep] = await Promise.all([collect('state', limit), collect('keep', limit)]);
      await host.invoke('finish_hook', { id, saved: { state, keep } });
    } catch (e) {
      // The plugin stopped waiting
      warn('cannot answer', e);
    }
  }

  function start(): Promise<boolean> {
    return (started ??= register());
  }

  function add<T>(kind: Kind, name: string, save: Save<T>, restore: Restore<T>): () => void {
    const part = { save, restore: restore as Restore<unknown> };
    parts[kind].set(name, part);
    apply(kind, name);
    void start();
    return () => {
      if (parts[kind].get(name) === part) parts[kind].delete(name);
    };
  }

  return {
    start,
    work(kind, active) {
      if (!host.available()) return;
      host.invoke('set_work', { kind, active }).catch((e) => warn(`cannot set the work ${kind}`, e));
    },
    keep: (name, save, restore) => add('keep', name, save, restore),
    screen: (name, save, restore) => add('state', name, save, restore),
    tabs<T extends string>(ui: { tab: T }) {
      return add<T>('state', 'tab', () => ui.tab, (tab) => (ui.tab = tab));
    },
    interrupt(run) {
      interrupts.add(run);
      void start();
      return () => void interrupts.delete(run);
    },
  };
}

/** The app's one registry */
export const updateRestart: UpdateRestart = createUpdateRestart({
  available: isTauri,
  invoke: <T>(command: string, args?: Record<string, unknown>) => invokeNative<T>('update-restart', command, args),
  async channel(onRequest) {
    const { Channel } = await import('@tauri-apps/api/core');
    const channel = new Channel<HookRequest>();
    channel.onmessage = onRequest;
    return channel;
  },
});
