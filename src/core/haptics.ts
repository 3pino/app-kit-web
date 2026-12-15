// 操作の合図の短い振動。Tauri の Android では、ネイティブの振動を使う（tauri-kit の `tauri-plugin-haptics`。`plugin:haptics|…`）。
// WebView の navigator.vibrate は、押している最中は user activation が無く拒否されることがあるため。
// それ以外は navigator.vibrate（対応していない環境では何もしない）。ネイティブの呼び出しが失敗しても握りつぶす。
//
// 使い方（アプリ）:
//   const haptics = createHaptics({ isEnabled: () => settings.haptics });
//   setHaptics(haptics.vibrate);            // @3pino/ui-kit-web/haptics（並べ替えの長押しの合図）も同じ振動にする
//   haptics.start();                         // 起動時と前面に戻るたびに、設定をネイティブへ送る
//   設定が変わるたびに haptics.sync();      // （subscribe を渡せば、start が購読する）
//
// ネイティブは、アプリの設定の他に、サイレント・集中モードでも止める。WebView の標準の振動（長押しなど）にも同じ判断を効かせる。
import { onForeground } from './foreground';
import { invokeNative } from './nativeInvoke';
import { isAndroid, isTauri } from './platform';

export type HapticsOptions = {
  /** アプリの設定が「振動する」か。振動のたびと、ネイティブへ送るときに読む */
  isEnabled: () => boolean;
  /** 設定の変更を知らせてもらう購読関数。渡せば start が購読し、変わるたびに sync する。返り値で外す */
  subscribe?: (notify: () => void) => () => void;
};

export type Haptics = {
  /** 短く振動する（ms）。設定がオフなら何もしない */
  vibrate: (ms: number) => void;
  /** 今の設定をネイティブへ送る。順番を保ち、進行中なら最後の値だけ送る。Android の Tauri 以外では何もしない */
  sync: () => void;
  /** 起動時の sync と、前面復帰・設定の変更（subscribe があれば）での sync を始める。返り値で止める（未送信の変更も捨てる） */
  start: () => () => void;
};

/** ネイティブの振動の口（プラグイン名）。コマンドは vibrate と set_enabled */
export const HAPTICS_PLUGIN = 'haptics';

export function createHaptics(options: HapticsOptions): Haptics {
  const native = () => isTauri() && isAndroid();
  let disposed = false;
  let generation = 0;
  let queue = Promise.resolve();

  async function nativeVibrate(ms: number): Promise<void> {
    try {
      // import を待つ間にオフにした場合も、遅れて振動させない
      await import('@tauri-apps/api/core');
      if (options.isEnabled()) await invokeNative(HAPTICS_PLUGIN, 'vibrate', { ms });
    } catch {
      // ネイティブの振動が使えない（コマンドが無い・失敗）ときは、振動しないだけ
    }
  }

  const vibrate = (ms: number): void => {
    if (!options.isEnabled()) return;
    if (native()) {
      void nativeVibrate(ms);
      return;
    }
    try {
      navigator.vibrate?.(ms);
    } catch {
      // 振動に対応しない環境（デスクトップなど）
    }
  };

  const sync = (): void => {
    if (!native()) return;
    const mine = ++generation;
    queue = queue
      .then(async () => {
        if (disposed || mine !== generation) return;
        await invokeNative(HAPTICS_PLUGIN, 'set_enabled', { enabled: options.isEnabled() });
      })
      .catch(() => {
        // 設定の変更・前面復帰でまた送る
        console.warn('[haptics] preference_sync_failed');
      });
  };

  const start = (): (() => void) => {
    if (!native()) return () => {};
    disposed = false;
    const offSubscribe = options.subscribe?.(sync);
    const offForeground = onForeground(sync);
    sync();
    return () => {
      disposed = true;
      generation++;
      offSubscribe?.();
      offForeground();
    };
  };

  return { vibrate, sync, start };
}
