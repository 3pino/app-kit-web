import { describe, expect, it, vi } from 'vitest';
import { TabUi } from './tabUi.svelte';

type Tab = 'home' | 'list' | 'settings';

class Ui extends TabUi<Tab> {
  sub: string | null = null;
  protected tabChanged(tab: Tab): void {
    if (tab !== 'settings') this.sub = null;
  }
}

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
});
