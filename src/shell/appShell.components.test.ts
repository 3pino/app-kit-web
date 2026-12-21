// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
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
