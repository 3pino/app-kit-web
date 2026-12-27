// 使っている機能に必要な権限の監視。開いたとき・戻ったとき・refresh で確認して、不足を onmissing に渡す。
// 同じ一覧は Pinohub に渡る（アプリを開いていない間の通知は Pinohub が出す）。Android 以外では呼ばない。
import { onForeground } from '../core/foreground';
import { shizuku, type NamedSetting } from './index';

export interface PermissionWatchOptions {
  /** いま必要な設定（機能のオン・オフで変わる） */
  items: () => NamedSetting[];
  /** 確認のたびに、不足しているものを受ける（ナビの印など） */
  onmissing: (missing: NamedSetting[]) => void;
  /** Pinohub の権限の通知から開かれた */
  onopen?: () => void;
  /** 確認と受け渡しの仕組み（テスト用） */
  backend?: Pick<typeof shizuku, 'watch' | 'takeOpenRequest'>;
}

export function startPermissionWatch(options: PermissionWatchOptions): { refresh: () => Promise<void>; stop: () => void } {
  const backend = options.backend ?? shizuku;
  let stopped = false;
  let latest = 0;

  async function refresh(): Promise<void> {
    const run = ++latest;
    const items = options.items();
    try {
      const result = await backend.watch(items);
      // 後の確認の結果を、先の遅い結果で上書きしない
      if (stopped || run !== latest) return;
      options.onmissing(items.filter((item) => result.items.some((r) => r.id === item.id && !r.ok)));
    } catch {
      // 確認できないときは、前の結果のまま
    }
  }

  async function takeOpen(): Promise<void> {
    try {
      if ((await backend.takeOpenRequest()) && !stopped) options.onopen?.();
    } catch {
      // 開かれ方が分からなくても、通常どおり開く
    }
  }

  const back = () => {
    void refresh();
    void takeOpen();
  };
  const off = onForeground(back);
  back();

  return {
    refresh,
    stop: () => {
      stopped = true;
      off();
    },
  };
}
