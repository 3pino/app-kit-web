// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import ThemePage from './ThemePage.svelte';
import ThemeRow from './ThemeRow.svelte';
import { ThemeStore, type ThemeState } from './theme.svelte';

// プラグインは偽物。返り値と、届くイベントを試験が決める
const calls: { command: string; args?: Record<string, unknown> }[] = [];
let answer: (command: string) => ThemeState | undefined;
let changed: (state: ThemeState) => void;
vi.mock('@tauri-apps/api/core', () => ({
  invoke: async (command: string, args?: Record<string, unknown>) => {
    calls.push({ command, args });
    return answer(command);
  },
}));
vi.mock('@tauri-apps/api/event', () => ({
  listen: async (_event: string, handler: (event: { payload: ThemeState }) => void) => {
    changed = (payload) => handler({ payload });
    return () => {};
  },
}));

// jsdom には CSSStyleSheet の replaceSync と adoptedStyleSheets が無い
class Sheet {
  css = '';
  replaceSync(css: string) {
    this.css = css;
  }
}

const standard: ThemeState = {
  available: true,
  editable: true,
  themes: ['明朝体', 'さくら'],
  missing: [],
  all: [],
  own: null,
  applied: [],
  css: [],
  error: null,
};
const sakura: ThemeState = { ...standard, all: ['さくら'], applied: ['さくら'], css: ['sakura{}'] };
const both: ThemeState = {
  ...standard,
  all: ['明朝体', 'さくら'],
  applied: ['明朝体', 'さくら'],
  css: ['mincho{}', 'sakura{}'],
};
const applied = (): string[] => (document.adoptedStyleSheets as unknown as Sheet[]).map((s) => s.css);

let instance: ReturnType<typeof mount> | undefined;
beforeEach(() => {
  calls.length = 0;
  answer = () => standard;
  localStorage.clear();
  vi.stubGlobal('CSSStyleSheet', Sheet);
  document.adoptedStyleSheets = [];
});
afterEach(async () => {
  if (instance) await unmount(instance);
  instance = undefined;
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
});

describe('ThemeStore', () => {
  it('applies the last CSS at once, then what the plugin says, one sheet each', async () => {
    localStorage.setItem('fixplor.themeCache', JSON.stringify(['old{}']));
    answer = () => both;
    const theme = new ThemeStore('fixplor');
    const started = theme.start();
    expect(applied()).toEqual(['old{}']);
    expect(document.documentElement.dataset.app).toBe('fixplor');
    await started;
    expect(applied()).toEqual(['mincho{}', 'sakura{}']);
    expect(localStorage.getItem('fixplor.themeCache')).toBe(JSON.stringify(both.css));
  });

  it('applies a cache of the version with one theme', async () => {
    localStorage.setItem('fixplor.themeCache', '[data-app] {}');
    const theme = new ThemeStore('fixplor');
    const started = theme.start();
    expect(applied()).toEqual(['[data-app] {}']);
    await started;
    expect(applied()).toEqual([]);
  });

  it('asks again when the screen comes back, where no change is heard', async () => {
    answer = () => ({ ...standard, editable: false });
    const theme = new ThemeStore('fixplor');
    await theme.start();
    answer = () => ({ ...sakura, editable: false });
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.waitFor(() => expect(applied()).toEqual(['sakura{}']));
  });

  it('follows changes, and forgets the CSS of the standard look', async () => {
    const theme = new ThemeStore('fixplor');
    await theme.start();
    changed(both);
    changed(sakura);
    expect(applied()).toEqual(['sakura{}']);
    changed(standard);
    expect(applied()).toEqual([]);
    expect(localStorage.getItem('fixplor.themeCache')).toBeNull();
  });

  it('keeps the message of a failed change', async () => {
    const theme = new ThemeStore('fixplor');
    await theme.start();
    answer = () => {
      throw 'テーマを保存できません';
    };
    expect(await theme.change({ kind: 'same', same: false })).toBe(false);
    expect(theme.error).toBe('テーマを保存できません');
  });
});

describe('ThemeRow and ThemePage', () => {
  const buttons = () => [...document.querySelectorAll('button')];
  const button = (label: string) =>
    buttons().find((b) => b.getAttribute('aria-label') === label || (b.textContent ?? '').trim() === label);
  const toggle = (label: string) =>
    document.querySelector<HTMLButtonElement>(`[role="switch"][aria-label="${label}"]`);
  const last = () => calls[calls.length - 1];

  async function show(state: ThemeState, page = true) {
    answer = () => state;
    const theme = new ThemeStore('fixplor');
    await theme.start();
    instance = page
      ? mount(ThemePage, { target: document.body, props: { theme, onback: () => {} } })
      : mount(ThemeRow, { target: document.body, props: { theme, onclick: () => {} } });
    flushSync();
    return theme;
  }

  it('names the themes in use on the row', async () => {
    await show(both, false);
    expect(document.body.textContent).toContain('明朝体、さくら');
    changed(standard);
    flushSync();
    expect(document.body.textContent).toContain('標準');
  });

  it('lists the themes with a switch each, and turns one on for all apps', async () => {
    await show(sakura);
    expect(toggle('明朝体')?.getAttribute('aria-checked')).toBe('false');
    expect(toggle('さくら')?.getAttribute('aria-checked')).toBe('true');
    answer = () => both;
    toggle('明朝体')?.click();
    await vi.waitFor(() =>
      expect(last()).toEqual({
        command: 'plugin:theme|change',
        args: { change: { kind: 'set', scope: 'all', theme: '明朝体', on: true } },
      }),
    );
    await vi.waitFor(() => expect(toggle('明朝体')?.getAttribute('aria-checked')).toBe('true'));
  });

  it('follows all apps in "this app" until that switch is turned off', async () => {
    await show(sakura);
    button('このアプリ')?.click();
    flushSync();
    // jsdom has no `inert`: Svelte sets the property
    const inert = () => (document.querySelector('.theme-list') as HTMLElement & { inert?: boolean }).inert;
    expect(inert()).toBe(true);
    answer = () => ({ ...sakura, own: ['さくら'] });
    toggle('全アプリと同じ')?.click();
    await vi.waitFor(() => expect(last().args).toEqual({ change: { kind: 'same', same: false } }));
    await vi.waitFor(() => expect(inert()).toBe(false));
  });

  it('opens a theme by its pencil, and the theme it makes', async () => {
    await show({ ...sakura, missing: ['明朝体'] });
    expect(button('明朝体を編集')).toBeUndefined();
    button('さくらを編集')?.click();
    await vi.waitFor(() => expect(last()).toEqual({ command: 'plugin:theme|open_file', args: { theme: 'さくら' } }));
    answer = () => ({ ...sakura, themes: ['さくら', '新しいテーマ'] });
    button('新しいテーマ')?.click();
    await vi.waitFor(() =>
      expect(last()).toEqual({ command: 'plugin:theme|open_file', args: { theme: '新しいテーマ' } }),
    );
    expect(calls[calls.length - 2]).toEqual({ command: 'plugin:theme|create', args: { scope: 'all' } });
  });

  it('has no file actions where files cannot be edited', async () => {
    await show({ ...sakura, editable: false });
    expect(button('さくらを編集')).toBeUndefined();
    expect(button('新しいテーマ')).toBeUndefined();
    expect(button('フォルダを開く')).toBeUndefined();
    expect(toggle('さくら')).not.toBeNull();
  });

  it('shows nothing where themes are not available', async () => {
    await show({ ...standard, available: false }, false);
    expect(document.body.textContent?.trim()).toBe('');
  });
});
