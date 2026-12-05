// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { invoke } from '@tauri-apps/api/core';
import { configurePlatform } from './platform';
import { createHaptics } from './haptics';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));

type Win = Window & { __TAURI_INTERNALS__?: unknown; __APP_PLATFORM__?: unknown };
const win = window as Win;
let stop = () => {};
let enabled = true;
const turn = () => new Promise((r) => setTimeout(r, 0));

function setNavigatorVibrate(fn: ((ms: number) => boolean) | undefined) {
  Object.defineProperty(navigator, 'vibrate', { configurable: true, value: fn });
}
/** Tauri の Android（Rust が入れた値で判定する） */
function tauriAndroid() {
  win.__TAURI_INTERNALS__ = {};
  win.__APP_PLATFORM__ = { os: 'android', desktop: false, android: true, capabilities: null };
}
function desktop() {
  win.__APP_PLATFORM__ = { os: 'linux', desktop: true, android: false, capabilities: null };
}
const make = (subscribe?: (notify: () => void) => () => void) => createHaptics({ isEnabled: () => enabled, subscribe });

beforeEach(() => {
  configurePlatform({ globalName: '__APP_PLATFORM__' });
  enabled = true;
  vi.mocked(invoke).mockReset();
  vi.mocked(invoke).mockResolvedValue(undefined);
});
afterEach(() => {
  stop();
  stop = () => {};
  delete win.__TAURI_INTERNALS__;
  delete win.__APP_PLATFORM__;
  setNavigatorVibrate(undefined);
  vi.restoreAllMocks();
});

describe('vibrate（操作の合図の振動）', () => {
  it('Tauri の Android では、ネイティブの振動を { ms } で呼び、WebView の振動は使わない', async () => {
    tauriAndroid();
    const nav = vi.fn(() => true);
    setNavigatorVibrate(nav);
    make().vibrate(12);
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledTimes(1));
    expect(invoke).toHaveBeenCalledWith('plugin:haptics|vibrate', { ms: 12 });
    expect(nav).not.toHaveBeenCalled();
  });

  it('設定がオフなら、ネイティブも WebView の振動も呼ばない', async () => {
    tauriAndroid();
    enabled = false;
    const nav = vi.fn(() => true);
    setNavigatorVibrate(nav);
    make().vibrate(12);
    await turn();
    expect(invoke).not.toHaveBeenCalled();
    expect(nav).not.toHaveBeenCalled();
  });

  it('ネイティブの読み込みを待つ間にオフになっても、遅れて振動しない', async () => {
    tauriAndroid();
    make().vibrate(12);
    enabled = false;
    await turn();
    expect(invoke).not.toHaveBeenCalled();
  });

  it('オフからオンへ変えると、次の操作から振動する', async () => {
    tauriAndroid();
    const h = make();
    enabled = false;
    h.vibrate(12);
    enabled = true;
    h.vibrate(12);
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledTimes(1));
  });

  it('ネイティブの振動が失敗しても、例外を外へ出さない（振動しないだけ）', async () => {
    tauriAndroid();
    vi.mocked(invoke).mockRejectedValue(new Error('command not found'));
    const h = make();
    expect(() => h.vibrate(12)).not.toThrow();
    await turn();
    expect(invoke).toHaveBeenCalledTimes(1);
  });

  it('Tauri でも Android でなければ（デスクトップ）、navigator.vibrate を使う', () => {
    win.__TAURI_INTERNALS__ = {};
    desktop();
    const nav = vi.fn((_ms: number) => true);
    setNavigatorVibrate(nav);
    make().vibrate(12);
    expect(nav).toHaveBeenCalledWith(12);
    expect(invoke).not.toHaveBeenCalled();
  });

  it('ブラウザーの Android（Tauri の外）でも、navigator.vibrate を使う', () => {
    win.__APP_PLATFORM__ = { os: 'android', desktop: false, android: true, capabilities: null };
    const nav = vi.fn((_ms: number) => true);
    setNavigatorVibrate(nav);
    make().vibrate(10);
    expect(nav).toHaveBeenCalledWith(10);
    expect(invoke).not.toHaveBeenCalled();
  });

  it('ブラウザーでも、設定がオフなら振動しない', () => {
    const nav = vi.fn((_ms: number) => true);
    setNavigatorVibrate(nav);
    enabled = false;
    make().vibrate(10);
    expect(nav).not.toHaveBeenCalled();
  });

  it('navigator.vibrate が無い・例外を投げるときも、何もせず例外を出さない', () => {
    const h = make();
    setNavigatorVibrate(undefined);
    expect(() => h.vibrate(12)).not.toThrow();
    setNavigatorVibrate(() => {
      throw new Error('denied');
    });
    expect(() => h.vibrate(12)).not.toThrow();
  });
});

describe('start・sync（設定をネイティブへ送る）', () => {
  it('起動時のオフと、その後の sync のオンをネイティブへ渡す', async () => {
    tauriAndroid();
    enabled = false;
    const h = make();
    stop = h.start();
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith('plugin:haptics|set_enabled', { enabled: false }));
    enabled = true;
    h.sync();
    await vi.waitFor(() => expect(invoke).toHaveBeenLastCalledWith('plugin:haptics|set_enabled', { enabled: true }));
    expect(vi.mocked(invoke).mock.calls.every(([c]) => c === 'plugin:haptics|set_enabled')).toBe(true);
  });

  it('subscribe を渡すと、start が購読し、通知のたびに送る。止めると外す', async () => {
    tauriAndroid();
    let notify = () => {};
    const off = vi.fn();
    const h = make((n) => {
      notify = n;
      return off;
    });
    stop = h.start();
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledTimes(1));
    enabled = false;
    notify();
    await vi.waitFor(() => expect(invoke).toHaveBeenLastCalledWith('plugin:haptics|set_enabled', { enabled: false }));
    stop();
    expect(off).toHaveBeenCalledOnce();
  });

  it('進行中なら順番を保ち、最後の値だけを送る（最後のオフを上書きしない）', async () => {
    tauriAndroid();
    let finish = (_value: unknown) => {};
    vi.mocked(invoke).mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    const h = make();
    stop = h.start();
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledOnce());
    enabled = false;
    h.sync();
    enabled = true;
    h.sync();
    enabled = false;
    h.sync();
    await turn();
    expect(invoke).toHaveBeenCalledOnce();
    finish(undefined);
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledTimes(2));
    expect(invoke).toHaveBeenLastCalledWith('plugin:haptics|set_enabled', { enabled: false });
  });

  it('止めると、未送信の変更と前面復帰の同期を解除する', async () => {
    tauriAndroid();
    const h = make();
    stop = h.start();
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledOnce());
    stop();
    enabled = false;
    h.sync();
    window.dispatchEvent(new Event('focus'));
    await turn();
    expect(invoke).toHaveBeenCalledOnce();
  });

  it('失敗しても、前面に戻ったときに今の値を送り直す', async () => {
    tauriAndroid();
    const log = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.mocked(invoke).mockRejectedValueOnce(new Error('fake failure'));
    stop = make().start();
    await vi.waitFor(() => expect(log).toHaveBeenCalledWith('[haptics] preference_sync_failed'));
    window.dispatchEvent(new Event('focus'));
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledTimes(2));
    expect(invoke).toHaveBeenLastCalledWith('plugin:haptics|set_enabled', { enabled: true });
  });

  it('Android の Tauri 以外では、購読も送信もしない', async () => {
    desktop();
    const subscribe = vi.fn(() => () => {});
    const h = make(subscribe);
    stop = h.start();
    h.sync();
    await turn();
    expect(subscribe).not.toHaveBeenCalled();
    expect(invoke).not.toHaveBeenCalled();
  });
});
