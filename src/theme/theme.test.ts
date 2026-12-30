// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import ThemeSettings from './ThemeSettings.svelte';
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
  all: '',
  own: null,
  themes: ['さくら'],
  applied: '',
  css: '',
  error: null,
};
const sakura: ThemeState = { ...standard, all: 'さくら', applied: 'さくら', css: ':root[data-app]{}' };
const applied = (): string => (document.adoptedStyleSheets as unknown as Sheet[]).map((s) => s.css).join('');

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
  it('applies the last CSS at once, then what the plugin says', async () => {
    localStorage.setItem('fixplor.themeCache', 'old{}');
    answer = () => sakura;
    const theme = new ThemeStore('fixplor');
    const started = theme.start();
    expect(applied()).toBe('old{}');
    expect(document.documentElement.dataset.app).toBe('fixplor');
    await started;
    expect(applied()).toBe(sakura.css);
    expect(localStorage.getItem('fixplor.themeCache')).toBe(sakura.css);
  });

  it('asks again when the screen comes back, where no change is heard', async () => {
    answer = () => ({ ...standard, editable: false });
    const theme = new ThemeStore('fixplor');
    await theme.start();
    answer = () => ({ ...sakura, editable: false });
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.waitFor(() => expect(applied()).toBe(sakura.css));
  });

  it('follows changes, and forgets the CSS of the standard look', async () => {
    const theme = new ThemeStore('fixplor');
    await theme.start();
    changed(sakura);
    expect(applied()).toBe(sakura.css);
    changed(standard);
    expect(applied()).toBe('');
    expect(localStorage.getItem('fixplor.themeCache')).toBeNull();
  });

  it('keeps the message of a failed choice', async () => {
    const theme = new ThemeStore('fixplor');
    await theme.start();
    answer = () => {
      throw 'テーマを保存できません';
    };
    await theme.select('all', 'さくら');
    expect(theme.error).toBe('テーマを保存できません');
  });
});

describe('ThemeSettings', () => {
  const selects = () => [...document.querySelectorAll('select')];
  const button = (label: string) =>
    [...document.querySelectorAll('button')].find((b) => (b.textContent ?? '').includes(label));

  async function show(state: ThemeState) {
    answer = () => state;
    const theme = new ThemeStore('fixplor');
    await theme.start();
    instance = mount(ThemeSettings, { target: document.body, props: { theme } });
    flushSync();
    return theme;
  }

  it('shows the two choices and keeps a chosen theme whose file is not there', async () => {
    await show({ ...standard, own: 'すみ' });
    const [all, own] = selects();
    expect([...all.options].map((o) => o.label)).toEqual(['標準', 'さくら', 'すみ']);
    expect([...own.options].map((o) => o.label)).toEqual(['全アプリと同じ', '標準', 'さくら', 'すみ']);
    expect(own.options[own.selectedIndex].label).toBe('すみ');
    expect(button('ファイルを開く')?.disabled).toBe(true);
  });

  it('chooses for this app, or the same as all apps', async () => {
    await show(standard);
    // 選択の返り値は、このアプリのテーマが「さくら」
    answer = () => ({ ...standard, own: 'さくら' });
    const own = selects()[1];
    // 呼び出しは、API の読み込みの後になる
    const choose = (index: number) => {
      own.value = own.options[index].value;
      own.dispatchEvent(new Event('change', { bubbles: true }));
    };
    choose(2);
    await vi.waitFor(() =>
      expect(calls.at(-1)).toEqual({ command: 'plugin:theme|select', args: { scope: 'own', theme: 'さくら' } }),
    );
    await vi.waitFor(() => expect(own.options[own.selectedIndex].label).toBe('さくら'));
    choose(0);
    await vi.waitFor(() => expect(calls.at(-1)?.args).toEqual({ scope: 'own', theme: null }));
  });

  it('opens the theme it makes', async () => {
    await show(standard);
    button('新しいテーマ')?.click();
    await vi.waitFor(() => expect(calls.at(-1)?.command).toBe('plugin:theme|open_file'));
    expect(calls.at(-2)?.command).toBe('plugin:theme|create');
  });

  it('shows nothing where themes are not available', async () => {
    await show({ ...standard, available: false });
    expect(document.body.textContent?.trim()).toBe('');
  });
});
