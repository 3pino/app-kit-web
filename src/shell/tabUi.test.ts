// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MOBILE_QUERY, TabUi } from './tabUi.svelte';

type Tab = 'home' | 'list' | 'settings';

class Ui extends TabUi<Tab> {
  sub: string | null = null;
  protected tabChanged(tab: Tab): void {
    if (tab !== 'settings') this.sub = null;
  }
}

function mockMatchMedia(initial: boolean) {
  let matches = initial;
  const listeners = new Set<(e: { matches: boolean }) => void>();
  const mq = {
    media: MOBILE_QUERY,
    get matches() {
      return matches;
    },
    addEventListener: (_type: string, cb: (e: { matches: boolean }) => void) => listeners.add(cb),
    removeEventListener: (_type: string, cb: (e: { matches: boolean }) => void) => listeners.delete(cb),
  };
  vi.stubGlobal('matchMedia', () => mq);
  return (next: boolean) => {
    matches = next;
    for (const cb of listeners) cb({ matches: next });
  };
}

beforeEach(() => {
  vi.unstubAllGlobals();
  document.documentElement.classList.remove('is-mobile');
  delete document.documentElement.dataset.devMobile;
});

describe('TabUi', () => {
  it('starts at home with nothing to go back to', () => {
    const ui = new Ui('home');
    expect(ui.tab).toBe('home');
    expect(ui.depth()).toBe(0);
    expect(ui.back()).toBe(false);
  });

  it('back from another tab goes home', () => {
    const ui = new Ui('home');
    ui.selectTab('list');
    expect(ui.depth()).toBe(1);
    expect(ui.back()).toBe(true);
    expect(ui.tab).toBe('home');
  });

  it('closes the newest layer first, removing it before calling close', () => {
    const ui = new Ui('home');
    ui.selectTab('settings');
    const first = vi.fn();
    let depthInClose = -1;
    ui.pushLayer(first);
    ui.pushLayer(() => (depthInClose = ui.depth()));
    expect(ui.depth()).toBe(3);
    expect(ui.back()).toBe(true);
    expect(depthInClose).toBe(2);
    expect(first).not.toHaveBeenCalled();
    expect(ui.back()).toBe(true);
    expect(first).toHaveBeenCalledOnce();
    expect(ui.back()).toBe(true);
    expect(ui.tab).toBe('home');
  });

  it('the remover is safe to call twice', () => {
    const ui = new Ui('home');
    const remove = ui.pushLayer(() => {});
    remove();
    remove();
    expect(ui.depth()).toBe(0);
  });

  it('selectTab closes open layers (newest first) after tabChanged', () => {
    const ui = new Ui('home');
    ui.selectTab('settings');
    ui.sub = 'android';
    const order: string[] = [];
    const removeA = ui.pushLayer(() => {
      order.push('a');
      removeA();
    });
    const removeB = ui.pushLayer(() => {
      order.push(`b:${ui.sub}`);
      removeB();
    });
    ui.selectTab('list');
    expect(order).toEqual(['b:null', 'a']);
    expect(ui.depth()).toBe(1);
  });

  it('toast and confirm go to the shared Shell', () => {
    const ui = new Ui('home');
    const id = ui.toast('hello', 'info', undefined, null);
    expect(ui.shell.toasts.map((t) => t.id)).toEqual([id]);
    void ui.confirm({ title: 't', okLabel: 'OK' });
    expect(ui.shell.confirmReq?.title).toBe('t');
  });

  it('toggles html.is-mobile and data-dev-mobile with forceMobile', () => {
    const setNarrow = mockMatchMedia(false);
    const ui = new Ui('home');
    const el = document.documentElement;
    expect(ui.isMobile).toBe(false);
    expect(ui.mobileForced).toBe(false);
    expect(el.classList.contains('is-mobile')).toBe(false);
    expect(el.dataset.devMobile).toBeUndefined();

    ui.forceMobile(true);
    expect(ui.isMobile).toBe(true);
    expect(ui.mobileForced).toBe(true);
    expect(el.classList.contains('is-mobile')).toBe(true);
    expect(el.dataset.devMobile).toBe('true');

    setNarrow(true);
    ui.forceMobile(false);
    expect(ui.isMobile).toBe(true);
    expect(ui.mobileForced).toBe(false);
    expect(el.classList.contains('is-mobile')).toBe(true);
    expect(el.dataset.devMobile).toBeUndefined();

    setNarrow(false);
    expect(ui.isMobile).toBe(false);
    expect(el.classList.contains('is-mobile')).toBe(false);
  });
});
