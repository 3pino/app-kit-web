// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import UpdateSettings from './UpdateSettings.svelte';
import { Updater, type UpdateBackend } from './updater.svelte';
import type { UpdateState } from './types';

// 設定の「バージョン」の行と、アップデートの表示・操作。Updater は本物、仕組みの口（backend）は何もしない偽物。
// state を直接書き換えて、画面の出し分けを見る。操作（check・install・openReleasePage）は呼ばれたかだけを見る。
const backend: UpdateBackend = {
  kind: () => 'desktop',
  version: async () => '0.1.0',
  checkDesktop: async () => null,
  relaunch: async () => {},
  fetchLatestAndroid: async () => ({ tag_name: 'v0.1.0', body: null, assets: [] }),
  canInstallAndroid: async () => true,
  openInstallSettings: async () => {},
  downloadAndInstallAndroid: async () => {},
  openReleasePage: async () => {},
};

let instance: ReturnType<typeof mount> | undefined;
afterEach(async () => {
  if (instance) await unmount(instance);
  instance = undefined;
  document.body.innerHTML = '';
});

function setup(opts: { supported?: boolean; version?: string | null; state?: UpdateState; notify?: (t: string) => void } = {}) {
  const updater = new Updater(backend, opts.supported ?? true);
  updater.version = opts.version === undefined ? '0.1.0' : opts.version;
  if (opts.state) updater.state = opts.state;
  const check = vi.spyOn(updater, 'check').mockResolvedValue();
  const install = vi.spyOn(updater, 'install').mockResolvedValue();
  const openReleasePage = vi.spyOn(updater, 'openReleasePage').mockResolvedValue();
  instance = mount(UpdateSettings, { target: document.body, props: { updater, appName: 'テスト', notify: opts.notify } });
  flushSync();
  return { updater, check, install, openReleasePage };
}
const text = (): string => document.body.textContent ?? '';
const button = (label: string): HTMLButtonElement | undefined =>
  [...document.querySelectorAll<HTMLButtonElement>('button')].find((b) => (b.textContent ?? '').includes(label) || b.getAttribute('aria-label') === label);

describe('UpdateSettings（バージョンの行とアップデート）', () => {
  it('対応していなければ「開発版」で、確認のボタンも出ない', () => {
    setup({ supported: false });
    expect(text()).toContain('開発版');
    expect(button('アップデートを確認')).toBeUndefined();
  });

  it('版を読む間は、文字を出さずに loader。待機中は状態の欄を出さない', () => {
    setup({ version: null });
    expect(document.querySelector('.update-version .loader')?.textContent).toBe('バージョンを確認中');
    expect(text()).not.toContain('…');
    expect(document.querySelector('.update-state')).toBeNull();
  });

  it('確認中は、確認のボタンが loader になる', () => {
    setup({ state: { kind: 'checking' } });
    expect(button('アップデートを確認')!.getAttribute('aria-busy')).toBe('true');
    expect(button('アップデートを確認')!.disabled).toBe(true);
    expect(button('アップデートを確認')!.querySelector('.loader')).not.toBeNull();
  });

  it('新しい版: 版番号とアップデートのボタン。リリースノートは出さない', () => {
    const { install } = setup({ state: { kind: 'available', version: '0.2.0', notes: '直したこと' } });
    expect(text()).toContain('v0.1.0');
    expect(text()).toContain('新しいバージョンがあります: v0.2.0');
    expect(text()).not.toContain('直したこと');
    button('アップデート')!.click();
    expect(install).toHaveBeenCalledOnce();
  });

  it('ダウンロード中: 割合と進み。確認のボタンは押せない', () => {
    const { updater } = setup({ state: { kind: 'downloading', downloaded: 40, total: 100 } });
    expect(text()).toContain('ダウンロード中 40%');
    expect(document.querySelector('progress')!.style.visibility).toBe('');
    expect(button('アップデートを確認')!.disabled).toBe(true);
    updater.state = { kind: 'installing' };
    flushSync();
    expect(text()).toContain('インストール中');
    expect(document.querySelector('progress')!.style.visibility).toBe('hidden');
  });

  it('全体の大きさが分からないダウンロードは、受け取った量のみで、バーを見せない', () => {
    setup({ state: { kind: 'downloading', downloaded: 3 * 1024 * 1024, total: null } });
    expect(text()).toContain('ダウンロード中 3.0 MB');
    expect(document.querySelector('progress')!.style.visibility).toBe('hidden');
  });

  it('許可が要るとき: 案内にアプリの名前を出し、「続ける」で install', () => {
    const { install } = setup({ state: { kind: 'permission' } });
    expect(text()).toContain('「不明なアプリのインストール」で テスト を許可');
    button('続ける')!.click();
    expect(install).toHaveBeenCalledOnce();
  });

  it('エラー: 理由とリリースページ', () => {
    const { openReleasePage } = setup({ state: { kind: 'error', message: '失敗' } });
    expect(text()).toContain('エラー: 失敗');
    button('リリースページを開く')!.click();
    expect(openReleasePage).toHaveBeenCalledOnce();
  });

  it('offers the update again, not the release page, when the app could not save', () => {
    const { install } = setup({ state: { kind: 'error', message: '入力中の内容を保存できません', unsaved: true } });
    expect(text()).toContain('エラー: 入力中の内容を保存できません');
    expect(text()).not.toContain('リリースページ');
    button('アップデート')!.click();
    expect(install).toHaveBeenCalledOnce();
  });

  it('「最新です」は、手で確認したときだけ知らせる（裏の確認では知らせない）', () => {
    const notify = vi.fn();
    const { updater, check } = setup({ notify });
    updater.state = { kind: 'latest' };
    flushSync();
    expect(notify).not.toHaveBeenCalled();
    updater.state = { kind: 'idle' };
    flushSync();
    button('アップデートを確認')!.click();
    expect(check).toHaveBeenCalledOnce();
    updater.state = { kind: 'latest' };
    flushSync();
    expect(notify).toHaveBeenCalledExactlyOnceWith('最新です');
    expect(document.querySelector('.update-state')).toBeNull();
  });
});
