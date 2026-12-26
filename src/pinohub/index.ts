/**
 * Pinohub の状態を画面で使う部分（3pino/tauri-kit の `tauri-plugin-pinohub` を呼ぶ）。
 * - `watchPinohubServer`: 状態の購読（PC はプラグインのイベント、Android は読み直し）
 * - `blockedView`: 接続できない状態の表示。`causeView`: アプリの接続が失敗したときの、Pinohub から分かる原因
 * - 画面の中央の表示は `pinohub/ConnectionState.svelte`
 * 使い方は development/pinohub.md。
 */
import { onForeground } from '../core/foreground';
import { invokeNative } from '../core/nativeInvoke';
import { isAndroid, isTauri } from '../core/platform';

/** 接続を妨げているもの（`connecting`・`connected` は妨げなし） */
export type PinohubPhase = 'missing' | 'old' | 'stopped' | 'unset' | 'denied' | 'connecting' | 'connected';

/** `plugin:pinohub|server` の返り値（項目の意味は tauri-kit の README） */
export interface PinohubServer {
  phase: PinohubPhase;
  installed: boolean;
  denied: boolean;
  v: number;
  /** サーバーのアドレス（`http://host:8100`）。未設定なら空 */
  url: string;
  login: string;
  state: string;
  error: string;
  version: string;
  /** `off`・`starting`・`login`・`approval`・`running`・`os`。古い Pinohub は空 */
  tailnet: string;
  /** `online`・`offline`・`unknown` */
  serverPeer: string;
  /** 経路の問題の文。無ければ空 */
  problem: string;
  /** アドレスが環境変数 `PINOHUB_SERVER_URL` から（開発） */
  overridden: boolean;
}

/** PC のプラグインが、状態が変わるたびに送るイベント */
export const PINOHUB_SERVER_EVENT = 'pinohub://server';

/** アプリが接続してよいか（使うアドレスがあるか） */
export function canConnect(server: PinohubServer): boolean {
  return server.phase === 'connecting' || server.phase === 'connected';
}

export function readPinohubServer(): Promise<PinohubServer> {
  return invokeNative<PinohubServer>('pinohub', 'server');
}

/** Pinohub を開く（PC は起動する）。無ければ配布ページ */
export function openPinohub(): Promise<void> {
  return invokeNative('pinohub', 'open');
}

export interface PinohubWatch {
  /** いま読み直す（アプリの接続が失敗したときなど） */
  refresh(): Promise<void>;
  stop(): void;
}

/**
 * 状態を購読する。初回と、変わるたびに `onChange`。Tauri の外では何もしない。
 * PC はプラグインのイベントで受ける。Android はイベントが無いので、接続済みになるまで `pollMs` おきに読み直す。
 * どちらも、画面に戻ったときに読み直す。読めなかったときは、前の状態のまま（次の回に読み直す）。
 */
export function watchPinohubServer(
  onChange: (server: PinohubServer) => void,
  { pollMs = 3000 }: { pollMs?: number } = {},
): PinohubWatch {
  if (!isTauri()) return { refresh: async () => {}, stop: () => {} };
  const android = isAndroid();
  let stopped = false;
  let last: PinohubServer | null = null;
  let told = '';
  /** 届いたイベントの数（読み取りの間に届いたら、読んだ値は古いので捨てる） */
  let events = 0;
  let reading: Promise<void> | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let unlisten: (() => void) | undefined;

  function emit(server: PinohubServer): void {
    if (stopped) return;
    last = server;
    const json = JSON.stringify(server);
    if (json === told) return;
    told = json;
    onChange(server);
  }

  function schedule(): void {
    clearTimeout(timer);
    const wanted = last === null || (android && last.phase !== 'connected');
    if (stopped || !wanted || document.visibilityState === 'hidden') return;
    timer = setTimeout(() => void refresh(), pollMs);
  }

  async function read(): Promise<void> {
    const before = events;
    try {
      const server = await readPinohubServer();
      if (before === events) emit(server);
    } catch {
      // 次の回に読み直す
    }
  }

  function refresh(): Promise<void> {
    if (stopped) return Promise.resolve();
    reading ??= read().finally(() => {
      reading = null;
      schedule();
    });
    return reading;
  }

  async function listenEvents(): Promise<void> {
    if (android) return;
    try {
      const { listen } = await import('@tauri-apps/api/event');
      const off = await listen<PinohubServer>(PINOHUB_SERVER_EVENT, (e) => {
        events++;
        emit(e.payload);
        schedule();
      });
      if (stopped) off();
      else unlisten = off;
    } catch {
      // イベントが使えない（権限が無い）: 画面に戻ったときに読み直す
    }
  }

  const offForeground = onForeground(() => void refresh());
  // 先に購読する（読み取りと購読の間の変化を取りこぼさない）
  void listenEvents().then(refresh);

  return {
    refresh,
    stop() {
      stopped = true;
      clearTimeout(timer);
      offForeground();
      unlisten?.();
    },
  };
}

/** 経路の 4 か所: このデバイス → Pinohub → サーバーのデバイス → サーバー */
export type ConnectionStop = 0 | 1 | 2 | 3;

export interface ConnectionNode {
  icon: 'phone' | 'laptop' | 'pinohub' | 'host' | 'server';
  name: string;
  kind: 'ok' | 'bad' | 'unknown';
  state: string;
}

/**
 * 経路の表示。`stop` で止まっている（`state` はそこの状態）。手前は正常、先は未確認。
 * `unknownFrom` を渡すと、そこから `stop` の手前までも未確認にする。
 */
export function connectionPath(
  stop: ConnectionStop,
  state: string,
  { android = isAndroid(), unknownFrom }: { android?: boolean; unknownFrom?: ConnectionStop } = {},
): ConnectionNode[] {
  const nodes = [
    { icon: android ? 'phone' : 'laptop', name: 'このデバイス', good: 'オンライン' },
    { icon: 'pinohub', name: 'Pinohub', good: '接続済み' },
    { icon: 'host', name: 'サーバーのデバイス', good: 'オンライン' },
    { icon: 'server', name: 'サーバー', good: '動作中' },
  ] as const;
  return nodes.map(({ icon, name, good }, i) => {
    if (i === stop) return { icon, name, kind: 'bad', state };
    const unknown = i > stop || (unknownFrom !== undefined && i >= unknownFrom);
    return { icon, name, kind: unknown ? 'unknown' : 'ok', state: unknown ? '未確認' : good };
  });
}

/** 画面の中央の表示の中身（`ConnectionState.svelte`） */
export interface ConnectionView {
  title: string;
  /** 2 行目 */
  detail?: string;
  /** 待っている（回るアイコンと題だけを出す） */
  busy?: boolean;
  path?: ConnectionNode[];
  /** ボタンの文字。押すと `onaction` */
  action?: string;
}

/** サーバーの管理者が直す原因の 2 行目 */
export const ASK_ADMIN = 'サーバーの管理者にお問い合わせください';

const OPEN = 'Pinohub を開く';
/** PC では、止まっている・古い Pinohub は「起動」 */
const launchLabel = (android: boolean) => (android ? OPEN : 'Pinohub を起動');

/** 接続できない状態（`canConnect` が偽）の表示。接続できる状態では null。ボタンは `openPinohub()` */
export function blockedView(server: PinohubServer, android: boolean = isAndroid()): ConnectionView | null {
  const stoppedAtPinohub = (state: string) => connectionPath(1, state, { android });
  switch (server.phase) {
    case 'missing':
      return { title: 'Pinohub が必要', action: 'Pinohub をインストール' };
    case 'old':
      return { title: 'Pinohub の更新が必要', path: stoppedAtPinohub('更新が必要'), action: launchLabel(android) };
    case 'stopped':
      return { title: 'Pinohub が停止中', path: stoppedAtPinohub('停止中'), action: launchLabel(android) };
    case 'unset':
      return { title: 'サーバーが未設定', path: stoppedAtPinohub('サーバーが未設定'), action: OPEN };
    case 'denied':
      return { title: 'Pinohub を利用できません', path: stoppedAtPinohub('利用できない'), action: OPEN };
    default:
      return null;
  }
}

/**
 * アプリがサーバーに届かなかった（HTTP の応答が無い）ときの、Pinohub から分かる原因。分からなければ null
 * （アプリが自分で判定する: サーバーの停止など）。接続できない状態は `blockedView`。ボタンは `openPinohub()`
 */
export function causeView(server: PinohubServer, android: boolean = isAndroid()): ConnectionView | null {
  if (!canConnect(server) || server.overridden) return null;
  const pinohub = (state: string) => connectionPath(1, state, { android });
  const device = (state: string) => connectionPath(2, state, { android });
  switch (server.tailnet) {
    case 'off':
      return { title: 'Pinohub が停止中', path: pinohub('停止中'), action: launchLabel(android) };
    case 'login':
      return { title: 'tailnet のログイン待ち', path: pinohub('ログイン待ち'), action: OPEN };
    case 'approval':
      return { title: 'このデバイスは未承認', detail: ASK_ADMIN, path: pinohub('未承認') };
  }
  if (server.problem) {
    const state = server.problem.includes('管理者権限') ? '管理者権限が必要' : '接続できない';
    return { title: server.problem, path: pinohub(state), action: OPEN };
  }
  if (server.serverPeer === 'offline') {
    return { title: 'サーバーのデバイスがオフライン', detail: ASK_ADMIN, path: device('オフライン') };
  }
  if (server.serverPeer === 'unknown' && server.tailnet === 'running') {
    return {
      title: '接続先が見つかりません',
      detail: 'Pinohub のアカウントとサーバーを確認してください',
      path: device('見つからない'),
      action: OPEN,
    };
  }
  return null;
}
