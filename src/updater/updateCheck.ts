import type { UpdateState } from './types';

// Timing of background checks (pure functions, for an app which watches versions itself) and the update badge

/** The interval of the periodic check after the start (6 hours). */
export const UPDATE_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;
/** The shortest time since the last check for one made when the focus comes back (1 hour). */
export const UPDATE_CHECK_FOCUS_GAP_MS = 60 * 60 * 1000;
/** How often the clock is looked at for the periodic check ([`isCheckDue`] decides). */
export const UPDATE_WATCH_TICK_MS = 30 * 60 * 1000;

/** Whether a check is due: `gapMs` or more since the last one (also with no record, or the clock set back). */
export function isCheckDue(now: number, lastCheckedAt: number | null, gapMs: number): boolean {
  if (lastCheckedAt === null || now < lastCheckedAt) return true;
  return now - lastCheckedAt >= gapMs;
}

/** 新しい版があることを示す点（ナビゲーションの設定の項目）の読み上げ用の文言 */
export const UPDATE_BADGE_LABEL = '新しいバージョンがあります';

/**
 * 新しい版があることを示す点を出すか。新しい版が見つかっていて、まだ入れていない間（待機・許可待ち・ダウンロード中）だけ true。
 * 確認中・最新・エラー・インストール中は false（入れ終わって新しい版がなくなったら消える）
 */
export function showUpdateBadge(state: UpdateState): boolean {
  return state.kind === 'available' || state.kind === 'permission' || state.kind === 'downloading';
}
