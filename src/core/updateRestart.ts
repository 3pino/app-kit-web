// The webview's side of tauri-plugin-update-restart (3pino/tauri-kit): work in progress, and what is saved before the
// app quits for an update and restored at the next start.
// The plugin keeps one set of hooks per webview and returns what was saved only once, so everything goes through here:
// an app only passes its drafts, tabs and other screen state.
//
// The WebView of an app in the background may not run. So what the parts hold is handed to the plugin as the app goes
// there (and at each `changed()`), for it to save if this window cannot answer.
import { invokeNative } from './nativeInvoke';
import { isTauri } from './platform';

/** A kind of work that quitting the app would interrupt. The plugin names each to the user */
export type WorkKind = 'call' | 'send' | 'transfer' | 'files' | 'download' | 'unsaved' | 'display';

export type HookRequest = { id: number; phase: 'save' | 'interrupt' };

export type UpdateRestartHost = {
  /** false (outside Tauri): nothing is registered */
  available(): boolean;
  /** Whether the app is in the background (nothing of it on screen) */
  hidden?(): boolean;
  /** Calls `listener` as the app goes to the background or comes back */
  watch?(listener: () => void): void;
  invoke<T>(command: string, args?: Record<string, unknown>): Promise<T>;
  /** The channel the plugin sends its requests on */
  channel(onRequest: (request: HookRequest) => void): Promise<unknown>;
};

type Save<T> = () => T | null | undefined | Promise<T | null | undefined>;
type Restore<T> = (value: T) => unknown;

export type UpdateRestart = {
  /**
   * Registers the hooks and restores what was saved, once (`keep`, `screen`, `tabs` and `interrupt` register them too).
   * Waits for the restores of the parts added so far. True when this start brings the app back after an update
   */
  start(): Promise<boolean>;
  /** Whether a kind of work is in progress in this window */
  work(kind: WorkKind, active: boolean): void;
  /**
   * What must not be lost (drafts, unsent messages, unsaved edits): `save` returns it for as long as it is needed, or null.
   * Carried across an update, however late the next start is; storing it after the restore is the app's job. A `save`
   * that throws or takes more than 3 seconds keeps the app from quitting. Returns the remover.
   *
   * `background` returns the same while the app is in the background, to be saved if it cannot answer then: it must not
   * wait for anything or change anything. While a `keep` has none, the app has to answer for itself
   */
  keep<T>(name: string, save: Save<T>, restore: Restore<T>, background?: Save<T>): () => void;
  /**
   * What is on screen (a sub-page, a panel): not restored more than 10 minutes later. `background` is as for `keep`;
   * without it, the part is left out when the app cannot answer. Returns the remover
   */
  screen<T>(name: string, save: Save<T>, restore: Restore<T>, background?: Save<T>): () => void;
  /** The current tab of a `TabUi`, as screen state */
  tabs<T extends string>(ui: { tab: T }): () => void;
  /** Runs after saving, before the app quits (ends a call). Returns the remover */
  interrupt(run: () => unknown): () => void;
  /**
   * What a `keep` or `screen` part returns has changed. To be called for each change that can happen while the app is in
   * the background (a message is posted, an upload ends); in front it does nothing
   */
  changed(): void;
};

// The plugin waits 5 seconds for a save: restores still running get 1 of them, then the parts get 3 to save. Screen
// state that takes longer is left out; what must not be lost and takes longer keeps the app from quitting
const RESTORE_LIMIT_MS = 1000;
const SAVE_LIMIT_MS = 3000;
const LATE = Symbol('late');
const after = (ms: number) => new Promise<typeof LATE>((resolve) => setTimeout(() => resolve(LATE), ms));
/** Why a part could not be saved, for the app's log: the error's name, as its message can quote what the user wrote */
const reason = (e: unknown) => {
  const name = (e as { name?: unknown } | null | undefined)?.name;
  return typeof name === 'string' && /^[\w.-]{1,40}$/.test(name) ? name : typeof e;
};

type Kind = 'state' | 'keep';
type Part = { save: Save<unknown>; restore: Restore<unknown>; background?: Save<unknown> };
type Answer = { restored: boolean; state: Record<string, unknown> | null; keep: Record<string, unknown> | null };

export function createUpdateRestart(host: UpdateRestartHost): UpdateRestart {
  const parts = { state: new Map<string, Part>(), keep: new Map<string, Part>() };
  // Restored values that no part has applied yet
  const pending = { state: new Map<string, unknown>(), keep: new Map<string, unknown>() };
  // The restores in progress, by name: a part added again meanwhile is not restored twice
  const applying = { state: new Map<string, Promise<void>>(), keep: new Map<string, Promise<void>>() };
  const interrupts = new Set<() => unknown>();
  let registered: Promise<boolean> | undefined;
  // What the plugin was last told: whether this window holds what must not be lost
  let holding = false;
  let connected = false;
  // The number of the latest take of a snapshot (an older one is not handed over), and whether the plugin has one
  let taken = 0;
  let handedOver = false;

  const warn = (what: string, e: unknown) => console.warn(`update restart: ${what}`, e);

  /** While it does, the plugin does not let the app quit without this window's answer */
  function tellHolding(): void {
    const holds = parts.keep.size > 0 || pending.keep.size > 0;
    if (holds === holding || !host.available()) return;
    holding = holds;
    host.invoke('set_keep', { active: holds }).catch((e) => warn('cannot tell what must be kept', e));
  }

  function apply(kind: Kind, name: string): void {
    const part = parts[kind].get(name);
    if (!part || !pending[kind].has(name) || applying[kind].has(name)) return;
    const value = pending[kind].get(name);
    const run = Promise.resolve()
      .then(() => part.restore(value))
      .then(() => {
        pending[kind].delete(name);
        tellHolding();
      })
      .catch((e) => warn(`cannot restore ${name}`, e))
      .finally(() => {
        applying[kind].delete(name);
        retake();
      });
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
      tellHolding();
      connected = true;
      host.watch?.(retake);
      retake();
      return saved.restored;
    } catch (e) {
      warn('not available', e);
      return false;
    }
  }

  const handOver = (saved: { state: unknown; keep: unknown } | null) => {
    host.invoke('set_snapshot', { saved }).catch((e) => warn('cannot hand over what is held', e));
  };

  /**
   * Withdraws the snapshot, which may be out of date from here on, and takes a new one if the app is in the background:
   * the plugin must not have an old one that stands in for what is there now
   */
  function retake(): void {
    const n = ++taken;
    if (handedOver) {
      handedOver = false;
      handOver(null);
    }
    if (connected && host.hidden?.()) void take(n);
  }

  async function take(n: number): Promise<void> {
    // A part with no way to be saved in the background has to be asked
    if ([...parts.keep.values()].some((part) => !part.background)) return;
    const limit = after(SAVE_LIMIT_MS);
    const [state, keep] = await Promise.all([collect('state', limit, true), collect('keep', limit, true)]);
    if (n !== taken || keep.failed.length > 0) return;
    handedOver = true;
    handOver({ state: state.values, keep: keep.values });
  }

  /** What the parts save, and those that could not, with why */
  async function collect(kind: Kind, limit: Promise<typeof LATE>, inBackground = false) {
    // What must not be lost is saved again until a part has restored it; screen state is only what the parts show
    const out: Record<string, unknown> = kind === 'keep' ? Object.fromEntries(pending.keep) : {};
    const failed: string[] = [];
    await Promise.all(
      [...parts[kind]].map(async ([name, part]) => {
        if (applying[kind].has(name)) {
          // Being restored: what was restored stays
          if (pending[kind].has(name)) out[name] = pending[kind].get(name);
          return;
        }
        // `save` may wait or change things, so only what was made for the background is called there
        const save = inBackground ? part.background : part.save;
        if (!save) return;
        try {
          const value = await Promise.race([save(), limit]);
          if (value === LATE) throw new DOMException('did not finish in time', 'TimeoutError');
          // Copied one by one, so that a value that cannot be sent leaves the others
          if (value !== null && value !== undefined) out[name] = JSON.parse(JSON.stringify(value));
        } catch (e) {
          warn(`cannot save ${name}`, e);
          failed.push(`${name}: ${reason(e)}`);
        }
      }),
    );
    return { values: Object.keys(out).length > 0 ? out : null, failed };
  }

  async function answer({ id, phase }: HookRequest): Promise<void> {
    // Said at once, so that the plugin waits for the answer and does not take the snapshot (which a plugin without
    // this command does not have)
    host.invoke('ack_hook', { id }).catch(() => {});
    await registered;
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
      const saved = { state: state.values, keep: keep.values };
      // With `keepFailed` the app does not quit. A plugin without it takes what was saved
      const keepFailed = keep.failed.join(', ');
      await host.invoke('finish_hook', keepFailed ? { id, saved, keepFailed } : { id, saved });
    } catch (e) {
      // The plugin stopped waiting
      warn('cannot answer', e);
    }
  }

  const registerOnce = () => (registered ??= register());

  async function start(): Promise<boolean> {
    const restored = await registerOnce();
    await Promise.all([...applying.state.values(), ...applying.keep.values()]);
    return restored;
  }

  function add<T>(kind: Kind, name: string, save: Save<T>, restore: Restore<T>, background?: Save<T>): () => void {
    const part = { save, restore: restore as Restore<unknown>, background };
    parts[kind].set(name, part);
    tellHolding();
    apply(kind, name);
    void registerOnce();
    retake();
    return () => {
      if (parts[kind].get(name) !== part) return;
      parts[kind].delete(name);
      tellHolding();
      retake();
    };
  }

  return {
    start,
    work(kind, active) {
      if (!host.available()) return;
      host.invoke('set_work', { kind, active }).catch((e) => warn(`cannot set the work ${kind}`, e));
    },
    keep: (name, save, restore, background) => add('keep', name, save, restore, background),
    screen: (name, save, restore, background) => add('state', name, save, restore, background),
    changed: retake,
    tabs<T extends string>(ui: { tab: T }) {
      const tab = () => ui.tab;
      return add<T>('state', 'tab', tab, (value) => (ui.tab = value), tab);
    },
    interrupt(run) {
      interrupts.add(run);
      void registerOnce();
      return () => void interrupts.delete(run);
    },
  };
}

/** The app's one registry */
export const updateRestart: UpdateRestart = createUpdateRestart({
  available: isTauri,
  hidden: () => document.visibilityState === 'hidden',
  watch: (listener) => document.addEventListener('visibilitychange', listener),
  invoke: <T>(command: string, args?: Record<string, unknown>) => invokeNative<T>('update-restart', command, args),
  async channel(onRequest) {
    const { Channel } = await import('@tauri-apps/api/core');
    const channel = new Channel<HookRequest>();
    channel.onmessage = onRequest;
    return channel;
  },
});
