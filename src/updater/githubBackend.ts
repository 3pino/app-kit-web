// GitHub のリリースと Tauri の updater を使う UpdateBackend。
//  - デスクトップ: Tauri の updater（latest.json の署名を、tauri.conf.json の公開鍵で確認する）と、入れ替えたあとの再起動。
//  - Android: GitHub の最新のリリースから APK を探し、共通のプラグイン（3pino/tauri-kit の apk-updater）で取って、インストーラーへ渡す。
//    取ってよい場所は、tauri.conf.json の plugins.apk-updater.repo（アプリのリリースだけ）。署名の照合はインストーラーが行う。
// Tauri の API は、使うときに読み込む（Tauri 以外・試験では読まれない）。
import { isAndroid, isTauri } from '../core/platform';
import { invokeNative } from '../core/nativeInvoke';
import { diagBackend } from '../diag/client';
import { tauriRestartPlugin } from './restartPlugin';
import type { AndroidRelease } from './types';
import { Updater, type UpdateBackend, type UpdaterOptions } from './updater.svelte';

export type GithubUpdateBackendOptions = {
  /** リリースを置く GitHub のリポジトリ（`owner/name`）。tauri.conf.json の `plugins.apk-updater.repo` と同じにする */
  repo: string;
  /** 更新の仕組み。既定は Android なら 'android'、それ以外は 'desktop' */
  kind?: () => 'desktop' | 'android' | 'none';
  /**
   * 版（`1.2.3`）から APK の名前を作る。GitHub の API が使えないとき（回数の上限）に、リリースの資産の名前を知るために使う。
   * 既定は `<リポジトリ名>_<版>_android-arm64.apk`
   */
  apkName?: (version: string) => string;
};

type Progress = { downloaded: number; total: number | null };

const PLUGIN = 'apk-updater';

/** 最新のリリースのページ（手で入れるときに開く） */
export function releasesUrl(repo: string): string {
  return `https://github.com/${repo}/releases/latest`;
}

export function latestApiUrl(repo: string): string {
  return `https://api.github.com/repos/${repo}/releases/latest`;
}

export function createGithubUpdateBackend(opts: GithubUpdateBackendOptions): UpdateBackend {
  const { repo } = opts;
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo)) throw new Error(`repo は owner/name の形にしてください: ${repo}`);
  const kind = opts.kind ?? (() => (isAndroid() ? 'android' : 'desktop'));
  const apkName = opts.apkName ?? ((version: string) => `${repo.split('/')[1]}_${version}_android-arm64.apk`);

  // Android 用の処理は、Android 以外では呼ばれない前提（呼ばれたら断る）
  const guard = (): void => {
    if (kind() !== 'android') throw new Error('Android 以外では、この操作は使えません');
  };

  /**
   * 「最新のリリース」のページの転送先（タグ）をデバイス側で読み、APK のアドレスを組み立てる。
   * GitHub の API（未認証は 1 時間に 60 回まで）の上限にかからない
   */
  async function latestWithoutApi(): Promise<AndroidRelease> {
    const { tag } = await invokeNative<{ tag: string }>(PLUGIN, 'latest_tag');
    const name = apkName(tag.replace(/^v/, ''));
    return {
      tag_name: tag,
      body: null,
      assets: [{ name, browser_download_url: `https://github.com/${repo}/releases/download/${tag}/${name}` }],
    };
  }

  // Whether apk-updater has `download` and `install` (tauri-kit v0.14.0 and earlier do not)
  let split = false;

  async function progressChannel(onProgress: (p: Progress) => void) {
    const { Channel } = await import('@tauri-apps/api/core');
    const channel = new Channel<Progress>();
    channel.onmessage = (p) => onProgress(p);
    return channel;
  }

  return {
    kind,
    restartPlugin: tauriRestartPlugin,
    async version() {
      const { getVersion } = await import('@tauri-apps/api/app');
      return getVersion();
    },
    async checkDesktop() {
      const { check } = await import('@tauri-apps/plugin-updater');
      const update = await check({ headers: { 'Cache-Control': 'no-cache' } });
      return update ?? null;
    },
    async relaunch() {
      const { relaunch } = await import('@tauri-apps/plugin-process');
      await relaunch();
    },
    async fetchLatestAndroid(): Promise<AndroidRelease> {
      guard();
      // 同じ IP の他の人が使うと、API は 403・429 になる。つながらないときや上限に当たったときは、API を使わない方法に切り替える
      let res: Response;
      try {
        res = await fetch(latestApiUrl(repo), { headers: { Accept: 'application/vnd.github+json' }, cache: 'no-store' });
      } catch {
        return latestWithoutApi();
      }
      // `status` is what the diagnostic log keeps of these
      if (res.status === 404) throw Object.assign(new Error('リリースが見つかりません'), { status: res.status });
      if (res.status === 403 || res.status === 429) return latestWithoutApi();
      if (!res.ok) throw Object.assign(new Error('GitHub に接続できません'), { status: res.status });
      return (await res.json()) as AndroidRelease;
    },
    async canInstallAndroid() {
      guard();
      const can = await invokeNative<{ granted: boolean; split?: boolean }>(PLUGIN, 'can_install');
      split = can.split === true;
      return can.granted;
    },
    async openInstallSettings() {
      guard();
      await invokeNative(PLUGIN, 'open_install_settings');
    },
    async downloadAndInstallAndroid(url, onProgress) {
      guard();
      await invokeNative(PLUGIN, 'download_and_install', { url, onProgress: await progressChannel(onProgress) });
    },
    async downloadAndroid(url, onProgress) {
      guard();
      if (!split) return false;
      const channel = await progressChannel(onProgress);
      const { ready } = await invokeNative<{ ready: boolean }>(PLUGIN, 'download', { url, onProgress: channel });
      return ready;
    },
    async installAndroid() {
      guard();
      const { again } = await invokeNative<{ again?: boolean }>(PLUGIN, 'install');
      return !again;
    },
    recordFailure(line) {
      // Without the diag plugin there is no log to write to
      if (isTauri()) void diagBackend.writeBatch([{ level: 'warn', scope: 'update', message: line }]).catch(() => {});
    },
    async openReleasePage() {
      const { openUrl } = await import('@tauri-apps/plugin-opener');
      await openUrl(releasesUrl(repo));
    },
  };
}

export function createGithubUpdater(opts: GithubUpdateBackendOptions & UpdaterOptions, supported = isTauri()): Updater {
  return new Updater(createGithubUpdateBackend(opts), supported, { confirm: opts.confirm });
}
