// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TabUi } from '../shell/tabUi.svelte';
import { createUpdateRestart, type HookRequest, type UpdateRestartHost } from './updateRestart';

type Saved = { state?: unknown; keep?: unknown };

/** The plugin: returns `saved` from `set_hooks`, and `ask` sends a request and waits for its `finish_hook` */
function fakeHost(saved: Saved = {}, over: Partial<UpdateRestartHost> = {}) {
  const calls: [string, Record<string, unknown> | undefined][] = [];
  const waiting = new Map<number, (answer: Saved | undefined) => void>();
  let send: (request: HookRequest) => void = () => {};
  let latest = 0;
  const host: UpdateRestartHost = {
    available: () => true,
    async invoke<T>(command: string, args?: Record<string, unknown>) {
      calls.push([command, args]);
      if (command === 'set_hooks') return { restored: true, state: saved.state ?? null, keep: saved.keep ?? null } as T;
      if (command === 'finish_hook') waiting.get(args!.id as number)?.(args!.saved as Saved | undefined);
      return undefined as T;
    },
    async channel(onRequest) {
      send = onRequest;
      return 'channel';
    },
    ...over,
  };
  const ask = (phase: HookRequest['phase']) =>
    new Promise<Saved | undefined>((resolve) => {
      const id = ++latest;
      waiting.set(id, resolve);
      send({ id, phase });
    });
  return { host, calls, ask, commands: () => calls.map(([command]) => command) };
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('createUpdateRestart', () => {
  it('registers the hooks once, however many parts there are', async () => {
    const { host, calls, commands } = fakeHost();
    const restart = createUpdateRestart(host);
    restart.screen('page', () => 'a', () => {});
    restart.keep('draft', () => 'b', () => {});
    restart.interrupt(() => {});
    expect(await restart.start()).toBe(true);
    expect(commands().filter((command) => command !== 'set_keep')).toEqual(['set_hooks']);
    expect(calls.find(([command]) => command === 'set_hooks')![1]).toEqual({ save: true, interrupt: true, onRequest: 'channel' });
  });

  it('tells the plugin while the window holds what must not be lost', async () => {
    const { host, calls } = fakeHost();
    const restart = createUpdateRestart(host);
    const told = () => calls.filter(([command]) => command === 'set_keep').map(([, args]) => args!.active);
    restart.screen('page', () => 'a', () => {});
    await restart.start();
    expect(told()).toEqual([]);
    const removeDraft = restart.keep('draft', () => null, () => {});
    const removeUnsent = restart.keep('unsent', () => null, () => {});
    removeDraft();
    expect(told()).toEqual([true]);
    removeUnsent();
    removeUnsent();
    expect(told()).toEqual([true, false]);
  });

  it('holds what was saved until a part has restored it', async () => {
    const { host, calls } = fakeHost({ keep: { draft: 'hi' } });
    const restart = createUpdateRestart(host);
    const told = () => calls.filter(([command]) => command === 'set_keep').map(([, args]) => args!.active);
    await restart.start();
    expect(told()).toEqual([true]);
    const remove = restart.keep('draft', () => null, () => {});
    await restart.start();
    remove();
    expect(told()).toEqual([true, false]);
  });

  it('start() waits for the restores of the parts added before it', async () => {
    const { host } = fakeHost({ state: { page: 'two' }, keep: { draft: 'hi' } });
    const restart = createUpdateRestart(host);
    const finish: (() => void)[] = [];
    const slow = () => new Promise<void>((resolve) => finish.push(resolve));
    restart.screen('page', () => null, slow);
    restart.keep('draft', () => null, slow);
    let started = false;
    const start = restart.start().then((restored) => ((started = true), restored));
    await vi.waitFor(() => expect(finish).toHaveLength(2));
    finish[0]();
    await new Promise((resolve) => setTimeout(resolve));
    expect(started).toBe(false);
    finish[1]();
    expect(await start).toBe(true);
  });

  it('gives each part what it saved, whether it is added before or after the answer', async () => {
    const { host } = fakeHost({ state: { page: 'two' }, keep: { draft: { text: 'hi' } } });
    const restart = createUpdateRestart(host);
    const page = vi.fn();
    const draft = vi.fn();
    restart.screen('page', () => null, page);
    await restart.start();
    restart.keep('draft', () => null, draft);
    await vi.waitFor(() => expect(draft).toHaveBeenCalledWith({ text: 'hi' }));
    expect(page).toHaveBeenCalledExactlyOnceWith('two');
  });

  it('saves what is on screen and what must not be lost apart, leaving out null', async () => {
    const { host, ask } = fakeHost();
    const restart = createUpdateRestart(host);
    restart.screen('page', () => 'two', () => {});
    restart.screen('panel', () => null, () => {});
    restart.keep('draft', async () => ({ text: 'hi' }), () => {});
    await restart.start();
    expect(await ask('save')).toEqual({ state: { page: 'two' }, keep: { draft: { text: 'hi' } } });
  });

  it('answers null when there is nothing, and nothing for a removed part', async () => {
    const { host, ask } = fakeHost();
    const restart = createUpdateRestart(host);
    const remove = restart.screen('page', () => 'two', () => {});
    await restart.start();
    remove();
    expect(await ask('save')).toEqual({ state: null, keep: null });
  });

  it('saves again what must not be lost and no part has restored, but not screen state', async () => {
    const { host, ask } = fakeHost({ state: { page: 'two' }, keep: { draft: 'hi' } });
    const restart = createUpdateRestart(host);
    await restart.start();
    expect(await ask('save')).toEqual({ state: null, keep: { draft: 'hi' } });
  });

  it('a part still restoring screen state keeps it', async () => {
    const { host, ask } = fakeHost({ state: { page: 'two' } });
    const restart = createUpdateRestart(host);
    vi.useFakeTimers();
    restart.screen('page', () => null, () => new Promise<void>(() => {}));
    await vi.advanceTimersByTimeAsync(0);
    const answer = ask('save');
    await vi.advanceTimersByTimeAsync(4000);
    expect(await answer).toEqual({ state: { page: 'two' }, keep: null });
  });

  it('a part owns what it restored', async () => {
    const { host, ask } = fakeHost({ keep: { unsent: ['one'] } });
    const restart = createUpdateRestart(host);
    let unsent: string[] = [];
    restart.keep<string[]>('unsent', () => (unsent.length ? unsent : null), (value) => (unsent = value));
    await restart.start();
    expect(await ask('save')).toEqual({ state: null, keep: { unsent: ['one'] } });
    unsent = [];
    expect(await ask('save')).toEqual({ state: null, keep: null });
  });

  it('answers a save only after what was restored has been applied', async () => {
    const { host, ask } = fakeHost({ keep: { draft: 'old' } });
    const restart = createUpdateRestart(host);
    let draft: string | null = null;
    let applyNow!: () => void;
    restart.keep<string>('draft', () => draft, (value) => new Promise<void>((resolve) => {
      applyNow = () => {
        draft = value;
        resolve();
      };
    }));
    await vi.waitFor(() => expect(applyNow).toBeDefined());
    let answered = false;
    const answer = ask('save').then((saved) => ((answered = true), saved));
    await Promise.resolve();
    await Promise.resolve();
    expect(answered).toBe(false);
    applyNow();
    expect(await answer).toEqual({ state: null, keep: { draft: 'old' } });
  });

  it('a restore that never finishes leaves the other parts their time to save', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { host, ask } = fakeHost({ state: { folders: 'net' } });
    const restart = createUpdateRestart(host);
    vi.useFakeTimers();
    restart.screen('folders', () => null, () => new Promise<void>(() => {}));
    restart.keep('draft', async () => {
      await new Promise((resolve) => setTimeout(resolve, 2000));
      return 'unsent';
    }, () => {});
    restart.keep('hangs', () => new Promise<string>(() => {}), () => {});
    await vi.advanceTimersByTimeAsync(0);
    let answer: Saved | undefined;
    void ask('save').then((saved) => (answer = saved));
    // The plugin waits 5 seconds: 1 for the restores and 3 for the saves stay under it
    await vi.advanceTimersByTimeAsync(4000);
    expect(answer).toEqual({ state: { folders: 'net' }, keep: { draft: 'unsent' } });
  });

  it('a part added again while its value is being restored is not restored twice', async () => {
    const { host } = fakeHost({ keep: { unsent: ['one'] } });
    const restart = createUpdateRestart(host);
    const list: string[] = [];
    let finish!: () => void;
    const restore = vi.fn(async (value: string[]) => {
      await new Promise<void>((resolve) => (finish = resolve));
      list.push(...value);
    });
    await restart.start();
    const remove = restart.keep<string[]>('unsent', () => list, restore);
    await vi.waitFor(() => expect(restore).toHaveBeenCalledOnce());
    remove();
    restart.keep<string[]>('unsent', () => list, restore);
    await Promise.resolve();
    finish();
    await vi.waitFor(() => expect(list).toEqual(['one']));
    expect(restore).toHaveBeenCalledOnce();
  });

  it('keeps what a part failed to restore, unless it has something newer', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { host, ask } = fakeHost({ keep: { draft: 'old' } });
    const restart = createUpdateRestart(host);
    let draft: string | null = null;
    restart.keep('draft', () => draft, () => {
      throw new Error('broken');
    });
    await restart.start();
    expect(await ask('save')).toEqual({ state: null, keep: { draft: 'old' } });
    draft = 'new';
    expect(await ask('save')).toEqual({ state: null, keep: { draft: 'new' } });
  });

  it('names what must not be lost and could not be saved, so that the app does not quit', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.useFakeTimers();
    const { host, calls, ask } = fakeHost();
    const restart = createUpdateRestart(host);
    restart.keep('draft', () => 'kept', () => {});
    restart.keep('hangs', () => new Promise<string>(() => {}), () => {});
    restart.keep('throws', () => {
      throw new Error('broken');
    }, () => {});
    restart.keep('unsendable', () => 1n, () => {});
    await restart.start();
    const answer = ask('save');
    await vi.advanceTimersByTimeAsync(4000);
    // What could be saved is sent too, for a plugin without `keepFailed`
    expect(await answer).toEqual({ state: null, keep: { draft: 'kept' } });
    const sent = calls.at(-1)![1]!;
    // With the kind of each error, and not its message, which can quote what the user wrote
    expect((sent.keepFailed as string).split(', ').sort()).toEqual(['hangs: TimeoutError', 'throws: Error', 'unsendable: TypeError']);
    expect(warn).toHaveBeenCalledTimes(3);
  });

  it('says that it got a request before it answers it', async () => {
    const { host, calls, ask } = fakeHost();
    const restart = createUpdateRestart(host);
    restart.keep('draft', () => new Promise<string>(() => {}), () => {});
    await restart.start();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.useFakeTimers();
    void ask('save');
    expect(calls.at(-1)).toEqual(['ack_hook', { id: 1 }]);
    await vi.advanceTimersByTimeAsync(4000);
  });

  describe('in the background', () => {
    function app(saved: Saved = {}) {
      let hidden = false;
      let listener = () => {};
      const fake = fakeHost(saved, { hidden: () => hidden, watch: (f) => void (listener = f) });
      const show = (visible: boolean) => {
        hidden = !visible;
        listener();
      };
      /** What was handed to the plugin, in order (null: withdrawn) */
      const handed = () => fake.calls.filter(([command]) => command === 'set_snapshot').map(([, args]) => args!.saved);
      return { ...fake, show, handed, restart: createUpdateRestart(fake.host) };
    }
    const settle = () => new Promise((resolve) => setTimeout(resolve));

    it('hands over what the parts hold, and withdraws it in front', async () => {
      const { restart, show, handed } = app();
      let draft: string | null = 'hi';
      const quit = vi.fn(() => 'waits for the sends');
      const closing = vi.fn(() => 'stops the copies');
      restart.screen('page', () => 'two', () => {}, () => 'two');
      restart.screen('window', closing, () => {});
      restart.keep('draft', quit, () => {}, () => draft);
      await restart.start();
      expect(handed()).toEqual([]);
      show(false);
      await settle();
      expect(handed()).toEqual([{ state: { page: 'two' }, keep: { draft: 'hi' } }]);
      // What was not made for the background is not called there
      expect(quit).not.toHaveBeenCalled();
      expect(closing).not.toHaveBeenCalled();

      // A change: the old one is withdrawn first. With nothing to keep, that is said too
      draft = null;
      restart.changed();
      expect(handed().at(-1)).toBeNull();
      await settle();
      expect(handed().at(-1)).toEqual({ state: { page: 'two' }, keep: null });

      show(true);
      expect(handed().at(-1)).toBeNull();
      restart.changed();
      await settle();
      expect(handed()).toHaveLength(4);
    });

    it('hands over nothing while a part cannot be saved there', async () => {
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      const { restart, show, handed } = app();
      restart.keep('draft', () => 'hi', () => {}, () => 'hi');
      const remove = restart.keep('files', () => 'file', () => {});
      await restart.start();
      show(false);
      await settle();
      expect(handed()).toEqual([]);

      remove();
      await settle();
      expect(handed()).toEqual([{ state: null, keep: { draft: 'hi' } }]);

      restart.keep('broken', () => 'x', () => {}, () => {
        throw new Error('not yet');
      });
      await settle();
      expect(handed().at(-1)).toBeNull();
    });

    it('does not hand over what a change has overtaken', async () => {
      const { restart, show, handed } = app();
      const finish: ((value: string) => void)[] = [];
      restart.keep('draft', () => null, () => {}, () => new Promise<string>((resolve) => finish.push(resolve)));
      await restart.start();
      show(false);
      restart.changed();
      finish[0]('old');
      await settle();
      expect(handed()).toEqual([]);
      finish[1]('new');
      await settle();
      expect(handed()).toEqual([{ state: null, keep: { draft: 'new' } }]);
    });

    it('includes what was restored and no part has taken yet', async () => {
      const { restart, show, handed } = app({ keep: { draft: 'hi' } });
      show(false);
      restart.tabs({ tab: 'list' });
      await restart.start();
      await settle();
      expect(handed().at(-1)).toEqual({ state: { tab: 'list' }, keep: { draft: 'hi' } });
    });
  });

  it('leaves out screen state that could not be saved, and the app quits', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.useFakeTimers();
    const { host, calls, ask } = fakeHost();
    const restart = createUpdateRestart(host);
    restart.screen('page', () => 'two', () => {});
    restart.screen('hangs', () => new Promise<string>(() => {}), () => {});
    restart.screen('throws', () => {
      throw new Error('broken');
    }, () => {});
    await restart.start();
    const answer = ask('save');
    await vi.advanceTimersByTimeAsync(4000);
    expect(await answer).toEqual({ state: { page: 'two' }, keep: null });
    expect(calls.at(-1)![1]).not.toHaveProperty('keepFailed');
  });

  it('runs what interrupts work, also when one of them fails', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { host, calls, ask } = fakeHost();
    const restart = createUpdateRestart(host);
    const order: string[] = [];
    restart.interrupt(() => {
      throw new Error('broken');
    });
    restart.interrupt(async () => void order.push('call'));
    const remove = restart.interrupt(() => void order.push('removed'));
    remove();
    await restart.start();
    await ask('interrupt');
    expect(order).toEqual(['call']);
    expect(calls.at(-1)).toEqual(['finish_hook', { id: 1 }]);
  });

  it('brings back the tab of a TabUi', async () => {
    const { host, ask } = fakeHost({ state: { tab: 'settings' } });
    const restart = createUpdateRestart(host);
    const ui = new TabUi<'home' | 'list' | 'settings'>('home');
    restart.tabs(ui);
    await vi.waitFor(() => expect(ui.tab).toBe('settings'));
    expect(ui.depth()).toBe(1);
    ui.selectTab('list');
    expect(await ask('save')).toEqual({ state: { tab: 'list' }, keep: null });
  });

  it('tells the plugin about work in progress', () => {
    const { host, calls } = fakeHost();
    const restart = createUpdateRestart(host);
    restart.work('call', true);
    restart.work('call', false);
    expect(calls).toEqual([
      ['set_work', { kind: 'call', active: true }],
      ['set_work', { kind: 'call', active: false }],
    ]);
  });

  it('does nothing outside Tauri', async () => {
    const { host, calls } = fakeHost({}, { available: () => false });
    const restart = createUpdateRestart(host);
    restart.screen('page', () => 'a', () => {});
    restart.work('send', true);
    expect(await restart.start()).toBe(false);
    expect(calls).toEqual([]);
  });

  it('does nothing in an app without the plugin', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const restore = vi.fn();
    const { host } = fakeHost({}, {
      invoke: async () => {
        throw 'plugin update-restart not found';
      },
    });
    const restart = createUpdateRestart(host);
    restart.screen('page', () => 'a', restore);
    expect(await restart.start()).toBe(false);
    expect(restore).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledOnce();
  });
});
