// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import { setBackLayer, TOOLTIP_DELAY_MS } from '@3pino/ui-kit-web';
import { openBackLayer } from '../../node_modules/@3pino/ui-kit-web/src/overlay';
import AppShellHost from '../test-support/AppShellHost.svelte';
import { TabUi } from './tabUi.svelte';

let instance: ReturnType<typeof mount> | undefined;
afterEach(async () => {
  if (instance) await unmount(instance);
  instance = undefined;
  document.body.innerHTML = '';
});

function start(ui: TabUi<string>, options = {}) {
  const target = document.createElement('div');
  document.body.appendChild(target);
  instance = mount(AppShellHost, { target, props: { ui, options } });
  flushSync();
}

function altLeft(): KeyboardEvent {
  const e = new KeyboardEvent('keydown', { key: 'ArrowLeft', altKey: true, cancelable: true });
  window.dispatchEvent(e);
  return e;
}

describe('startAppShell', () => {
  it('Alt+Left goes back, and stops the browser only when it went somewhere (handled)', () => {
    const ui = new TabUi<string>('home');
    start(ui);
    expect(altLeft().defaultPrevented).toBe(false);
    ui.selectTab('other');
    expect(altLeft().defaultPrevented).toBe(true);
    expect(ui.tab).toBe('home');
  });

  it("backKey 'always' stops the browser even with nowhere to go", () => {
    const ui = new TabUi<string>('home');
    start(ui, { backKey: 'always' });
    expect(altLeft().defaultPrevented).toBe(true);
  });

  it('draws the tooltips, of a title set by a plugin too', () => {
    vi.useFakeTimers();
    start(new TabUi<string>('home'));
    const el = document.body.appendChild(document.createElement('div'));
    el.title = 'from a plugin';
    el.dispatchEvent(new MouseEvent('pointerover', { bubbles: true }));
    vi.advanceTimersByTime(TOOLTIP_DELAY_MS);
    expect(document.querySelector('.tooltip')?.textContent).toBe('from a plugin');
    vi.useRealTimers();
  });

  it("backKey 'none' leaves Alt+Left to the app", () => {
    const ui = new TabUi<string>('home');
    start(ui, { backKey: 'none' });
    ui.selectTab('other');
    expect(altLeft().defaultPrevented).toBe(false);
    expect(ui.tab).toBe('other');
  });

  describe('update', () => {
    const watch = () => ({ updater: { supported: true, state: { kind: 'idle' as const }, check: vi.fn(async () => {}) }, keyPrefix: 'app', notify: vi.fn() });
    afterEach(() => localStorage.clear());

    it('does not start the background update watch even when deps are passed', () => {
      const deps = watch();
      start(new TabUi<string>('home'), { update: deps });
      expect(deps.updater.check).not.toHaveBeenCalled();
      expect(deps.notify).not.toHaveBeenCalled();
    });

    it('does not start the background update watch when a function returns deps', () => {
      const deps = watch();
      const getter = vi.fn(() => deps);
      start(new TabUi<string>('home'), { update: getter });
      expect(getter).not.toHaveBeenCalled();
      expect(deps.updater.check).not.toHaveBeenCalled();
      expect(deps.notify).not.toHaveBeenCalled();
    });

    it('starts nothing when a function returns null', () => {
      const deps = watch();
      start(new TabUi<string>('home'), { update: () => (null as typeof deps | null) });
      expect(deps.updater.check).not.toHaveBeenCalled();
    });
  });

  it('back cancels an open confirmation', async () => {
    const ui = new TabUi<string>('home');
    start(ui);
    const answer = ui.confirm({ title: 'Delete?', okLabel: 'Delete' });
    flushSync();
    expect(ui.depth()).toBe(1);
    expect(ui.back()).toBe(true);
    await expect(answer).resolves.toBe(false);
    flushSync();
    expect(ui.depth()).toBe(0);
  });

  describe('value lists (ui-kit-web)', () => {
    it('back closes them through confirmLayer.pushLayer, until the app unmounts', async () => {
      const ui = new TabUi<string>('home');
      start(ui);
      const close = vi.fn();
      openBackLayer(close);
      expect(ui.back()).toBe(true);
      expect(close).toHaveBeenCalledOnce();
      await unmount(instance!);
      instance = undefined;
      openBackLayer(close);
      expect(ui.depth()).toBe(0);
    });

    it('calls a pushLayer that is a method on its own object', () => {
      class Layers {
        closers: (() => void)[] = [];
        request = () => null;
        pushLayer(close: () => void) {
          this.closers.push(close);
          return () => {
            this.closers = this.closers.filter((c) => c !== close);
          };
        }
      }
      const layers = new Layers();
      start(new TabUi<string>('home'), { confirmLayer: layers });
      const close = () => {};
      const remove = openBackLayer(close);
      expect(layers.closers).toEqual([close]);
      remove();
      expect(layers.closers).toEqual([]);
    });

    it('backLayer is used instead when it is passed', () => {
      const ui = new TabUi<string>('home');
      const remove = vi.fn();
      const backLayer = vi.fn(() => remove);
      start(ui, { backLayer });
      const close = () => {};
      openBackLayer(close)();
      expect(backLayer).toHaveBeenCalledWith(close);
      expect(remove).toHaveBeenCalledOnce();
      expect(ui.depth()).toBe(0);
    });

    it('registers nothing without a layer stack', () => {
      setBackLayer(null);
      const ui = new TabUi<string>('home');
      start(ui, { confirmLayer: undefined });
      openBackLayer(() => {});
      expect(ui.depth()).toBe(0);
    });
  });

  it('external links go to openExternal', () => {
    const ui = new TabUi<string>('home');
    const openExternal = vi.fn();
    start(ui, { openExternal });
    const a = document.createElement('a');
    a.href = 'https://example.com/page';
    document.body.appendChild(a);
    a.click();
    expect(openExternal).toHaveBeenCalledWith('https://example.com/page');
  });

  it("backNav 'always' keeps the history as deep as back can go", () => {
    const ui = new TabUi<string>('home');
    const push = vi.spyOn(history, 'pushState');
    start(ui, { backNav: 'always' });
    ui.selectTab('other');
    flushSync();
    expect(push).toHaveBeenCalledWith({ testDepth: 1 }, '');
    push.mockRestore();
  });
});
