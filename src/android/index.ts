/**
 * Android の権限の確認と「修正」（3pino/tauri-kit の `tauri-plugin-shizuku`）。
 * 足りない設定は、設定画面へ案内せずに、Shizuku を通して shell の権限で付ける。
 * 画面の部品は `android/SettingChecks.svelte`。
 */
import { invokeNative } from '../core/nativeInvoke';

/** Shizuku の状態（tauri-plugin-shizuku の `status` の `state`） */
export type ShizukuState = 'not_installed' | 'not_running' | 'too_old' | 'no_permission' | 'denied' | 'ready';

/**
 * 設定の名前。`battery`・`notifications`・`secure_settings`・`usage_access`・`overlay`・`all_files`・
 * `notification_policy`・`vpn`・`shizuku`・`permission:<権限>`・`accessibility:<クラス>`・
 * `notification_listener:<クラス>`・`device_admin:<クラス>`（クラスは完全な名前）。仕様は tauri-kit の README の
 * 「shizuku の使い方」
 */
export type SettingId = string;

/** 確認する設定と、画面と通知に出す名前 */
export interface NamedSetting {
  id: SettingId;
  name: string;
}

/** 1 つの設定の確認の結果。`error` は直せなかった理由（`shizuku_<state>`・`failed: …`・`unsupported`・`unknown`） */
export interface SettingResult {
  id: SettingId;
  ok: boolean;
  error: string | null;
}

export interface ChecksResult {
  state: ShizukuState;
  /** 入っている Shizuku のアプリ（無ければ null） */
  manager: string | null;
  items: SettingResult[];
}

/** 確認と「修正」の仕組み。普通は `shizukuBackend`。画面を別のプロセスで動かすアプリ（pinohub）は、自分の経路を渡す */
export interface SettingsBackend {
  check(items: SettingId[]): Promise<ChecksResult>;
  fix(items: SettingId[]): Promise<ChecksResult>;
  /** Shizuku のアプリを開く。開けたら true */
  openShizuku(): Promise<boolean>;
}

const call = <T>(cmd: string, args?: Record<string, unknown>) => invokeNative<T>('shizuku', cmd, args);

export const shizuku = {
  status: () => call<{ state: ShizukuState; manager: string | null }>('status'),
  /** Shizuku の許可の画面を出して、回答を待つ */
  request: () => call<{ state: ShizukuState; manager: string | null }>('request'),
  openManager: async () => (await call<{ opened: boolean }>('open_manager')).opened,
  check: (items: SettingId[]) => call<ChecksResult>('check', { items }),
  /** 足りないものを Shizuku で付けて、確認し直す（許可がまだなら、先に Shizuku の許可の画面が出る） */
  fix: (items: SettingId[]) => call<ChecksResult>('fix', { items }),
  /** このアプリの「アプリ情報」（shell で変えられないものだけに使う） */
  openAppSettings: async () => (await call<{ opened: boolean }>('open_app_settings')).opened,
  /** 使っている機能に必要な設定を保存し、Pinohub の通知を更新させる。返り値は check と同じ */
  watch: (items: NamedSetting[]) => call<ChecksResult>('watch', { items }),
  /** Pinohub の権限の通知から開かれたか（一度だけ true） */
  takeOpenRequest: async () => (await call<{ permissions: boolean }>('take_open_request')).permissions,
};

export const shizukuBackend: SettingsBackend = {
  check: shizuku.check,
  fix: shizuku.fix,
  openShizuku: shizuku.openManager,
};

/** Shizuku の状態の説明（ready 以外。利用者がすること） */
export const SHIZUKU_TEXT: Record<Exclude<ShizukuState, 'ready'>, string> = {
  not_installed: 'Shizuku がインストールされていません。Shizuku をインストールして開始すると、ここから直せます',
  not_running: 'Shizuku が動作していません。Shizuku のアプリで開始してから、もう一度「修正」を押してください',
  too_old: 'Shizuku が古いです。更新してから、もう一度「修正」を押してください',
  no_permission: '「修正」を押すと、Shizuku の許可の画面が出ます',
  denied: 'Shizuku で許可されていません。Shizuku のアプリで、このアプリを許可してください',
};

/** 直せなかった理由の文。`null` は直った */
export function fixErrorText(error: string | null): string | null {
  if (error === null) return null;
  if (error.startsWith('shizuku_')) {
    const state = error.slice('shizuku_'.length) as ShizukuState;
    return state === 'ready' ? null : (SHIZUKU_TEXT[state] ?? 'Shizuku が使えません');
  }
  if (error === 'unsupported') return 'この Android では、自動では修正できません';
  if (error === 'unknown') return 'この項目は確認できません';
  return '修正できませんでした';
}
