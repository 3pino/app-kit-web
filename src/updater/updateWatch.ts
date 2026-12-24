import { getItem, setItem } from '../core/storage';
import { canBackgroundCheck, isCheckDue, UPDATE_CHECK_FOCUS_GAP_MS, UPDATE_CHECK_INTERVAL_MS, versionToNotify } from './updateCheck';
import type { UpdateState } from './types';

// アプリのアップデートを裏で確認し、新しい版があれば通知する（対応している環境のみ）。
// 起動時・6 時間おき・フォーカスが戻ったとき（前回から 1 時間たっていれば）に確認する。同じ版の通知は 1 回のみ。
// 通知の方法（文言・表示・押したときの動作）はアプリが notify で決める。時刻と通知済みの版は localStorage に置く（キーは updateWatchKeys）。

/** 定期の確認の時計の刻み（間隔の判定は isCheckDue で行う） */
export const UPDATE_WATCH_TICK_MS = 30 * 60 * 1000;

/** 保存キー（アプリの名前を前に付ける）。アプリの localKeys の登録や試験で使う */
export function updateWatchKeys(keyPrefix: string): { checkedAt: string; notified: string } {
  return { checkedAt: `${keyPrefix}.updateCheckedAt`, notified: `${keyPrefix}.updateNotifiedVersion` };
}

export type UpdateWatchDeps = {
  /** 確認する相手（Updater の使う部分）。試験では偽物を渡す */
  updater: { supported: boolean; state: UpdateState; check(opts?: { quiet?: boolean }): Promise<void> };
  /** 保存キーの前に付けるアプリの名前（'disnans' など） */
  keyPrefix: string;
  /** 新しい版を通知する（同じ版では 1 回のみ呼ぶ） */
  notify(version: string): void;
  now?: () => number;
};

function lastCheckedAt(key: string): number | null {
  const raw = getItem(key);
  const n = raw === null ? NaN : Number(raw);
  return Number.isFinite(n) ? n : null;
}

/** 確認を始める。戻り値の関数で止める */
export function startUpdateWatch(deps: UpdateWatchDeps): () => void {
  const { updater } = deps;
  if (!updater.supported) return () => {};
  const now = deps.now ?? Date.now;
  const keys = updateWatchKeys(deps.keyPrefix);

  async function run(gapMs: number): Promise<void> {
    if (!isCheckDue(now(), lastCheckedAt(keys.checkedAt), gapMs)) return;
    if (!canBackgroundCheck(updater.state)) return;
    setItem(keys.checkedAt, String(now()));
    await updater.check({ quiet: true });
    const version = versionToNotify(updater.state, getItem(keys.notified));
    if (version) {
      setItem(keys.notified, version);
      deps.notify(version);
    }
  }

  // 起動時は必ず確認する
  void run(0);
  const timer = setInterval(() => void run(UPDATE_CHECK_INTERVAL_MS), UPDATE_WATCH_TICK_MS);
  const onVisible = () => {
    if (document.visibilityState === 'visible') void run(UPDATE_CHECK_FOCUS_GAP_MS);
  };
  document.addEventListener('visibilitychange', onVisible);
  window.addEventListener('focus', onVisible);
  return () => {
    clearInterval(timer);
    document.removeEventListener('visibilitychange', onVisible);
    window.removeEventListener('focus', onVisible);
  };
}
