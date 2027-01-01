// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import { injectedPlatform } from '../test-support/tauriEnv';
import ConnectionState from './ConnectionState.svelte';
import {
  ASK_ADMIN,
  blockedView,
  causeView,
  connectionPath,
  watchPinohubServer,
  type PinohubServer,
  type PinohubWatch,
} from './index';

// Pinohub の状態の購読と、画面の中央の表示。プラグインとイベントは偽物。

const tauri = vi.hoisted(() => ({
  invoke: vi.fn(),
  listen: vi.fn(),
  unlisten: vi.fn(),
}));
vi.mock('@tauri-apps/api/core', () => ({ invoke: tauri.invoke }));
vi.mock('@tauri-apps/api/event', () => ({ listen: tauri.listen }));

function server(over: Partial<PinohubServer> = {}): PinohubServer {
  return {
    phase: 'connected',
    installed: true,
    denied: false,
    v: 1,
    url: 'http://s:8100',
    login: 'a@github',
    state: 'connected',
    error: '',
    version: '0.3.17',
    tailnet: 'running',
    serverPeer: 'online',
    problem: '',
    overridden: false,
    ...over,
  };
}

function useTauri(os: 'linux' | 'android'): void {
  Object.assign(window, { __TAURI_INTERNALS__: {}, __APP_PLATFORM__: injectedPlatform(os) });
}

let watch: PinohubWatch | undefined;
let instance: ReturnType<typeof mount> | undefined;
let emitEvent: (s: PinohubServer) => void = () => {};

beforeEach(() => {
  vi.useFakeTimers();
  tauri.invoke.mockReset();
  tauri.unlisten.mockReset();
  tauri.listen.mockReset();
  tauri.listen.mockImplementation(async (_name: string, handler: (e: { payload: PinohubServer }) => void) => {
    emitEvent = (payload) => handler({ payload });
    return tauri.unlisten;
  });
});
afterEach(async () => {
  watch?.stop();
  watch = undefined;
  if (instance) await unmount(instance);
  instance = undefined;
  document.body.innerHTML = '';
  delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
  delete (window as unknown as Record<string, unknown>).__APP_PLATFORM__;
  vi.useRealTimers();
});

/** 購読の開始（動的 import と読み取り）が終わるまで進める */
const settle = () => vi.advanceTimersByTimeAsync(0);
const settled = async (check: () => void) => vi.waitFor(check);

describe('watchPinohubServer', () => {
  it('PC: 読んだ状態と、イベントの変化を、変わったときだけ知らせる', async () => {
    useTauri('linux');
    tauri.invoke.mockResolvedValue(server({ phase: 'stopped', state: 'off' }));
    const seen: string[] = [];
    watch = watchPinohubServer((s) => seen.push(s.phase));
    await settled(() => expect(seen).toEqual(['stopped']));
    expect(tauri.listen).toHaveBeenCalledWith('pinohub://server', expect.any(Function));
    expect(tauri.invoke).toHaveBeenCalledWith('plugin:pinohub|server');

    emitEvent(server({ phase: 'stopped', state: 'off' }));
    emitEvent(server());
    expect(seen).toEqual(['stopped', 'connected']);
    // イベントで受けるので、読み直さない
    await vi.advanceTimersByTimeAsync(30_000);
    expect(tauri.invoke).toHaveBeenCalledTimes(1);

    watch.stop();
    expect(tauri.unlisten).toHaveBeenCalled();
    emitEvent(server({ phase: 'unset' }));
    expect(seen).toEqual(['stopped', 'connected']);
  });

  it('読み取りの間に届いたイベントを、古い読み取りで戻さない', async () => {
    useTauri('linux');
    let answer: (s: PinohubServer) => void = () => {};
    tauri.invoke.mockImplementation(() => new Promise((resolve) => (answer = resolve)));
    const seen: string[] = [];
    watch = watchPinohubServer((s) => seen.push(s.phase));
    await settled(() => expect(tauri.invoke).toHaveBeenCalled());
    emitEvent(server());
    answer(server({ phase: 'stopped' }));
    await settle();
    expect(seen).toEqual(['connected']);
  });

  it('Android: 接続済みになるまで読み直し、画面に戻ったときにも読む', async () => {
    useTauri('android');
    tauri.invoke
      .mockResolvedValueOnce(server({ phase: 'stopped', state: 'off' }))
      .mockRejectedValueOnce(new Error('busy'))
      .mockResolvedValue(server());
    const seen: string[] = [];
    watch = watchPinohubServer((s) => seen.push(s.phase), { pollMs: 1000 });
    await settled(() => expect(seen).toEqual(['stopped']));
    expect(tauri.listen).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1000);
    await vi.advanceTimersByTimeAsync(1000);
    await settled(() => expect(seen).toEqual(['stopped', 'connected']));
    const reads = tauri.invoke.mock.calls.length;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(tauri.invoke).toHaveBeenCalledTimes(reads);
    window.dispatchEvent(new Event('focus'));
    await settled(() => expect(tauri.invoke).toHaveBeenCalledTimes(reads + 1));
  });

  it('停止中はすぐに確定しない: 少し続いてから停止中', async () => {
    useTauri('linux');
    tauri.invoke.mockResolvedValue(server({ phase: 'stopped', state: 'off' }));
    const titles: (string | null)[] = [];
    watch = watchPinohubServer((s) => titles.push(blockedView(s, false)?.title ?? null), { settleMs: 2000 });
    await settle();
    await settled(() => expect(titles).toEqual(['接続中']));
    await vi.advanceTimersByTimeAsync(2000);
    expect(titles).toEqual(['接続中', 'Pinohub が停止中']);
    // 接続してから止まったときも、同じように待つ。待っている間に戻れば、停止中は出さない
    emitEvent(server());
    emitEvent(server({ phase: 'stopped', state: 'off' }));
    emitEvent(server({ phase: 'connecting', state: 'connecting' }));
    await vi.advanceTimersByTimeAsync(10_000);
    expect(titles).toEqual(['接続中', 'Pinohub が停止中', null, '接続中', null]);
  });

  it('refresh は、途中の読み取りの結果で済ませず、呼んだ後にもう 1 回読む', async () => {
    useTauri('android');
    const answers: ((s: PinohubServer) => void)[] = [];
    tauri.invoke.mockImplementation(() => new Promise((resolve) => answers.push(resolve)));
    const seen: string[] = [];
    watch = watchPinohubServer((s) => seen.push(s.phase));
    await settled(() => expect(answers).toHaveLength(1));

    let done = false;
    const first = watch.refresh();
    const second = watch.refresh();
    void second.then(() => (done = true));
    expect(first).toBe(second);
    // 呼ぶ前に尋ねた読み取りは、接続済みと答える
    answers[0](server());
    await settled(() => expect(answers).toHaveLength(2));
    expect(done).toBe(false);
    answers[1](server({ phase: 'unset', url: '' }));
    await first;
    expect(seen).toEqual(['connected', 'unset']);
    expect(tauri.invoke).toHaveBeenCalledTimes(2);
  });

  it('Tauri の外では何もしない', async () => {
    watch = watchPinohubServer(() => {
      throw new Error('not called');
    });
    await watch.refresh();
    expect(tauri.invoke).not.toHaveBeenCalled();
  });
});

describe('表示の中身', () => {
  it('接続できない状態は、状態と操作', () => {
    expect(blockedView(server({ phase: 'missing' }), true)).toEqual({ title: 'Pinohub が必要', action: 'Pinohub をインストール' });
    for (const [phase, title, pc] of [
      ['old', 'Pinohub の更新が必要', 'Pinohub を起動'],
      ['stopped', 'Pinohub が停止中', 'Pinohub を起動'],
      ['unset', 'サーバーが未設定', 'Pinohub を開く'],
      ['denied', 'Pinohub を利用できません', 'Pinohub を開く'],
    ] as const) {
      expect(blockedView(server({ phase }), false)).toMatchObject({ title, action: pc });
      expect(blockedView(server({ phase }), true)).toMatchObject({ title, action: 'Pinohub を開く' });
    }
    expect(blockedView(server({ phase: 'connecting' }), true)).toBeNull();
    expect(blockedView(server(), true)).toBeNull();
  });

  it('届かないときの原因は、直す順に 1 つ', () => {
    const title = (over: Partial<PinohubServer>) => causeView(server(over), false)?.title ?? null;
    const unlisted = (url: string) => title({ url, serverPeer: 'unknown' });
    expect(title({ tailnet: 'login', problem: 'x', serverPeer: 'offline' })).toBe('tailnet のログイン待ち');
    expect(title({ tailnet: 'approval', serverPeer: 'unknown' })).toBe('このデバイスは未承認');
    // 起動中（PC のコアの起動し直しの待ちも）は、ほかの原因を言わない
    expect(causeView(server({ tailnet: 'starting', serverPeer: 'unknown', problem: 'x' }), false)).toEqual({ title: '接続中', busy: true });
    // 止まっているとは言えない: 接続できない状態の停止中は blockedView
    expect(title({ tailnet: 'off', serverPeer: 'unknown' })).toBeNull();
    expect(title({ problem: 'Pinohub に管理者権限が必要', serverPeer: 'offline' })).toBe('Pinohub に管理者権限が必要');
    expect(title({ serverPeer: 'offline' })).toBe('サーバーのデバイスがオフライン');
    // tailnet のアドレスなのに一覧に無い: 接続先の誤り
    for (const url of ['http://s.tail1.ts.net:8100', 'https://S.Tail1.TS.net.', 'http://100.64.0.9:8100', 'http://100.127.255.1:8100']) {
      expect(unlisted(url), url).toBe('接続先が見つかりません');
    }
    // 一覧に無いのが当たり前かもしれない: LAN・サブネットルート・公開の名前・短い名前・tailnet の IPv6
    for (const url of [
      'http://192.168.1.5:8100',
      'http://100.63.0.1:8100',
      'http://100.128.0.1:8100',
      'https://pino.example.com',
      'http://nas:8100',
      'http://[fd7a:115c:a1e0::1]:8100',
      'not a url',
    ]) {
      expect(unlisted(url), url).toBeNull();
    }
    expect(causeView(server({ serverPeer: 'offline' }), false)?.detail).toBe(ASK_ADMIN);
    // サーバーのデバイスはオンライン: Pinohub からは分からない
    expect(title({})).toBeNull();
    // 古い Pinohub・OS の Tailscale・開発のアドレス: 分からない
    expect(title({ tailnet: '', serverPeer: 'unknown' })).toBeNull();
    expect(title({ tailnet: 'os', serverPeer: 'unknown' })).toBeNull();
    expect(title({ overridden: true, serverPeer: 'offline' })).toBeNull();
    // 接続できない状態は blockedView
    expect(title({ phase: 'stopped', tailnet: 'off' })).toBeNull();
  });

  it('経路は、止まった所より手前が正常、先が未確認', () => {
    const path = connectionPath(2, 'オフライン', { android: true });
    expect(path.map((n) => n.kind)).toEqual(['ok', 'ok', 'bad', 'unknown']);
    expect(path.map((n) => n.state)).toEqual(['オンライン', '接続済み', 'オフライン', '未確認']);
    expect(path[0].icon).toBe('phone');
    expect(connectionPath(3, '応答なし', { android: false, unknownFrom: 1 }).map((n) => n.kind)).toEqual([
      'ok',
      'unknown',
      'unknown',
      'bad',
    ]);
  });
});

describe('ConnectionState', () => {
  const text = () => document.body.textContent ?? '';

  it('題・経路・ボタンを出して、押すと知らせる', () => {
    const onaction = vi.fn();
    instance = mount(ConnectionState, {
      target: document.body,
      props: { view: blockedView(server({ phase: 'stopped' }), false)!, onaction },
    });
    flushSync();
    expect(text()).toContain('Pinohub が停止中');
    expect(document.querySelectorAll('li')).toHaveLength(4);
    expect(document.querySelector('li.bad')?.textContent).toContain('停止中');
    const button = document.querySelector('button')!;
    expect(button.textContent).toContain('Pinohub を起動');
    button.click();
    expect(onaction).toHaveBeenCalled();
  });

  it('待っている間は、回るアイコンと題だけ', () => {
    instance = mount(ConnectionState, { target: document.body, props: { view: { title: '接続中', busy: true } } });
    flushSync();
    expect(text()).toContain('接続中');
    expect(document.querySelector('.spin')).not.toBeNull();
    expect(document.querySelector('button')).toBeNull();
  });
});
