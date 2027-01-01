import { isNewer } from '../core/semver';
import { updateFailureLine, type UpdateStage } from './failure';
import type { RestartPlugin, UpdateStatus } from './restartPlugin';
import type { AndroidRelease, DesktopDownloadEvent, DesktopUpdate, UpdateState } from './types';

// アプリ自身のアップデート（デスクトップは Tauri のアップデーター、Android は APK を直接入れる）。
// 仕組みに触る部分（Tauri の呼び出し・GitHub への問い合わせ・APK のインストール）は UpdateBackend として受け取る。

export type UpdateBackend = {
  /** 更新の仕組み。'none' なら何もしない（ブラウザの開発など） */
  kind(): 'desktop' | 'android' | 'none';
  /** いまの版（取れなければ例外。表示できないだけなので、無視してよい） */
  version(): Promise<string>;
  /** デスクトップ: 新しい版があれば、その更新。無ければ null */
  checkDesktop(): Promise<DesktopUpdate | null>;
  /** デスクトップ: 更新のあと、アプリを起動し直す */
  relaunch(): Promise<void>;
  /** tauri-plugin-update-restart. Left out, or an app without the plugin: install (and relaunch) without saving */
  restartPlugin?: RestartPlugin;
  /**
   * Desktop: runs once the new version is installed, before the app starts again (Linux; on Windows the installer quits
   * the app first). A failure does not stop the restart
   */
  afterInstall?(): Promise<void>;
  /** Android: 最新のリリース（失敗は例外。例外はログに残り、画面には決まった文が出る） */
  fetchLatestAndroid(): Promise<AndroidRelease>;
  /** Android: APK を入れてよいか（許可）。許可がなければ、許可の画面を開く */
  canInstallAndroid(): Promise<boolean>;
  openInstallSettings(): Promise<void>;
  /** Android: APK を取得して入れる（進みを onProgress へ） */
  downloadAndInstallAndroid(url: string, onProgress: (p: { downloaded: number; total: number | null }) => void): Promise<void>;
  /**
   * Android: gets the APK ready without installing it, so that the app saves before `installAndroid`. False: it cannot,
   * and nothing is done; `downloadAndInstallAndroid` does both. Left out: always both
   */
  downloadAndroid?(url: string, onProgress: (p: { downloaded: number; total: number | null }) => void): Promise<boolean>;
  /** Android: installs what `downloadAndroid` got ready. False: it is gone, download it again */
  installAndroid?(): Promise<boolean>;
  /** リリースのページを開く（手で入れる場合） */
  openReleasePage(): Promise<void>;
  /** Keeps a failed update in the diagnostic log: `line` is `updateFailureLine`'s. Must not throw */
  recordFailure?(line: string): void;
};

// Shown instead of what failed, which is in the words of the mechanism (mostly English); that goes to the log
const CHECK_FAILED = 'アップデートを確認できませんでした。インターネット接続を確認して、しばらくしてからお試しください';
const DOWNLOAD_FAILED = 'ダウンロードできませんでした。インターネット接続を確認して、しばらくしてからお試しください';
const UPDATE_FAILED = 'アップデートできませんでした';

function failureMessage(during: UpdateState['kind']): string {
  if (during === 'checking') return CHECK_FAILED;
  return during === 'downloading' ? DOWNLOAD_FAILED : UPDATE_FAILED;
}

function stageOf(during: UpdateState['kind']): UpdateStage {
  if (during === 'checking') return 'check';
  return during === 'downloading' ? 'download' : 'install';
}

/**
 * The app could not be saved (`prepare`, `restart`): installing by hand would lose what it holds. Its message is the
 * plugin's, written for the screen
 */
class NotSaved extends Error {}

function notSaved(e: unknown): never {
  throw new NotSaved(e instanceof Error ? e.message : String(e));
}

/** Asks the user; `confirm` of the app's `TabUi` or `Shell` */
export type UpdateConfirm = (opts: { title: string; body: string; okLabel: string }) => Promise<boolean>;

export type UpdaterOptions = {
  /** Needed with tauri-plugin-update-restart: asked before an update interrupts work in progress */
  confirm?: UpdateConfirm;
};

export class Updater {
  version = $state<string | null>(null);
  state = $state<UpdateState>({ kind: 'idle' });
  /** 更新の仕組みがあるか（デスクトップ版・Android 版だけ true） */
  readonly supported: boolean;
  private apply: (() => Promise<void>) | null = null;
  private busy = false;
  /** Also settable later, when the confirmation dialog does not exist yet as this is made */
  confirm: UpdateConfirm | undefined;

  constructor(
    private readonly backend: UpdateBackend,
    supported: boolean,
    options: UpdaterOptions = {},
  ) {
    this.supported = supported;
    this.confirm = options.confirm;
  }

  async loadVersion(): Promise<void> {
    if (!this.supported || this.version) return;
    try {
      this.version = await this.backend.version();
    } catch {
      // 表示できないだけ
    }
  }

  /** quiet なら（定期の確認）、失敗しても画面にエラーを出さず、待機中に戻す */
  async check(opts: { quiet?: boolean } = {}): Promise<void> {
    if (!this.supported || this.busy) return;
    this.busy = true;
    try {
      await this.refresh(false);
    } catch (e) {
      console.warn('update check failed:', e);
      this.backend.recordFailure?.(updateFailureLine('check', e));
      this.state = opts.quiet ? { kind: 'idle' } : { kind: 'error', message: CHECK_FAILED };
    } finally {
      this.busy = false;
    }
  }

  async install(): Promise<void> {
    const { state } = this;
    const offered = state.kind === 'available' || state.kind === 'permission' || (state.kind === 'error' && state.unsaved);
    if (!this.supported || this.busy || !offered) return;
    this.busy = true;
    try {
      // 通知後に次の版が出ていることがある。古い URL や Update を使わず、
      // 許可画面から戻った場合も含め、押すたびに最新を確認してから取得する。
      await this.refresh(true);
      await this.apply?.();
    } catch (e) {
      console.warn('update failed:', e);
      // Saving comes after the download, while the screen still shows that
      const line = e instanceof NotSaved ? updateFailureLine('install', e, 'save') : updateFailureLine(stageOf(this.state.kind), e);
      this.backend.recordFailure?.(line);
      this.state =
        e instanceof NotSaved
          ? { kind: 'error', message: e.message, unsaved: true }
          : { kind: 'error', message: failureMessage(this.state.kind) };
    } finally {
      this.apply = null;
      this.busy = false;
    }
  }

  private async refresh(prepareInstall: boolean): Promise<void> {
    this.state = { kind: 'checking' };
    this.apply = null;
    await this.loadVersion();
    if (this.backend.kind() === 'android') await this.checkAndroid(prepareInstall);
    else await this.checkDesktop(prepareInstall);
  }

  async openReleasePage(): Promise<void> {
    await this.backend.openReleasePage();
  }

  private async checkDesktop(prepareInstall: boolean): Promise<void> {
    const update = await this.backend.checkDesktop();
    if (!update) {
      this.state = { kind: 'latest' };
      return;
    }
    const available: UpdateState = { kind: 'available', version: update.version, notes: update.body ?? null };
    this.state = available;
    if (!prepareInstall) {
      await update.close();
      return;
    }
    this.apply = async () => {
      try {
        await this.installDesktop(update, available);
      } finally {
        // The installer may have released it already
        await update.close().catch(() => {});
      }
    };
  }

  private async installDesktop(update: DesktopUpdate, available: UpdateState): Promise<void> {
    const plugin = this.backend.restartPlugin;
    const status = plugin ? await plugin.status() : null;
    if (!plugin || !status) return this.installAndRelaunch(update);

    // Asked before the download, and again about work that starts after that. Cancelling changes nothing
    const mark = await this.confirmWork(status);
    if (mark === null) return;
    if (plugin.os() === 'windows') await this.installOnWindows(plugin, mark, update, available);
    else await this.installOnLinux(plugin, mark, update, available);
  }

  private async installAndRelaunch(update: DesktopUpdate): Promise<void> {
    const progress = this.startDownload();
    await update.downloadAndInstall((ev) => {
      if (ev.event === 'Finished') this.state = { kind: 'installing' };
      else progress(ev);
    });
    this.state = { kind: 'installing' };
    await this.runAfterInstall();
    await this.backend.relaunch();
  }

  /** Download, save and interrupt, then run the installer, which quits and starts the app */
  private async installOnWindows(plugin: RestartPlugin, mark: string, update: DesktopUpdate, available: UpdateState): Promise<void> {
    if (!update.download || !update.install) throw new Error('the update cannot be downloaded and installed separately');
    await update.download(this.startDownload());
    if ((await this.prepareConfirmed(plugin, mark)) === null) {
      this.state = available;
      return;
    }
    this.state = { kind: 'installing' };
    try {
      await update.install();
    } catch (e) {
      // The installer did not start (UAC dismissed): restart, back to how the app was
      await plugin.abort().catch(() => {});
      throw e;
    }
  }

  /** Download, install the deb while the app runs, then save and restart */
  private async installOnLinux(plugin: RestartPlugin, mark: string, update: DesktopUpdate, available: UpdateState): Promise<void> {
    if (update.rid === undefined) throw new Error('the update has no `rid` to download the deb with');
    const deb = await plugin.downloadDeb(update.rid, this.startDownload());
    try {
      for (;;) {
        this.state = { kind: 'installing' };
        const outcome = await plugin.installDeb(deb, mark);
        if (outcome.result === 'installed') break;
        const next = outcome.result === 'confirm' ? await this.confirmWork(outcome.status) : null;
        if (next === null) {
          this.state = available;
          return;
        }
        mark = next;
      }
    } finally {
      void plugin.close(deb).catch(() => {});
    }
    await this.runAfterInstall();
    for (;;) {
      const outcome = await plugin.restart(mark).catch(notSaved);
      // 'deferred': work started during the install, and the app restarts by itself once it ends
      if (outcome.result === 'restarting' || outcome.result === 'deferred') return;
      const next = outcome.result === 'confirm' ? await this.confirmWork(outcome.status) : null;
      if (next === null) break;
      mark = next;
    }
    this.state = available;
  }

  /**
   * `prepare`, asking again about work that started since `mark`. The mark of what was saved; null when the user cancels
   * or the app is already saving for another update
   */
  private async prepareConfirmed(plugin: RestartPlugin, mark: string): Promise<string | null> {
    for (;;) {
      const outcome = await plugin.prepare(mark).catch(notSaved);
      if (outcome.result === 'ready') return mark;
      const next = outcome.result === 'confirm' ? await this.confirmWork(outcome.status) : null;
      if (next === null) return null;
      mark = next;
    }
  }

  /** The mark that confirms the work in `status`, asked about only when there is work; null when the user cancels */
  private async confirmWork(status: UpdateStatus): Promise<string | null> {
    if (status.work.length === 0) return status.mark;
    if (!this.confirm) throw new Error('Updater needs `confirm` to interrupt work in progress');
    const body = status.work.map((w) => w.label).join('\n');
    const ok = await this.confirm({ title: '中断して更新しますか？', body, okLabel: '更新' });
    return ok ? status.mark : null;
  }

  /** Shows the download, and returns what follows its progress */
  private startDownload(): (ev: DesktopDownloadEvent) => void {
    let downloaded = 0;
    let total: number | null = null;
    this.state = { kind: 'downloading', downloaded, total };
    return (ev) => {
      if (ev.event === 'Started') total = ev.data.contentLength ?? null;
      else if (ev.event === 'Progress') downloaded += ev.data.chunkLength;
      else return;
      this.state = { kind: 'downloading', downloaded, total };
    };
  }

  private async runAfterInstall(): Promise<void> {
    try {
      await this.backend.afterInstall?.();
    } catch (e) {
      // The new version is installed: start it anyway
      console.warn('after installing the update:', e);
    }
  }

  private async checkAndroid(prepareInstall: boolean): Promise<void> {
    const rel = await this.backend.fetchLatestAndroid();
    const latest = rel.tag_name.replace(/^v/, '');
    if (!this.version || !isNewer(latest, this.version)) {
      this.state = { kind: 'latest' };
      return;
    }
    const apks = rel.assets.filter((a) => a.name.toLowerCase().endsWith('.apk'));
    const apk =
      apks.find((a) => /universal/i.test(a.name)) ?? apks.find((a) => /arm64|aarch64/i.test(a.name)) ?? apks[0];
    if (!apk) throw new Error(`v${latest} に APK がありません`);

    const available: UpdateState = { kind: 'available', version: latest, notes: rel.body };
    this.state = available;
    if (!prepareInstall) return;
    this.apply = async () => {
      if (!(await this.backend.canInstallAndroid())) {
        this.state = { kind: 'permission' };
        await this.backend.openInstallSettings();
        return;
      }
      await this.installOnAndroid(apk.browser_download_url, available);
    };
  }

  /**
   * With the plugin: download, then save and interrupt, then install, so that what is done during the download is saved
   * too. If saving fails, nothing is installed. Where downloading and installing are one command (`downloadAndroid`
   * answers false or is left out), save before it. The app goes on running until the install replaces it, so save once more after
   */
  private async installOnAndroid(url: string, available: UpdateState): Promise<void> {
    const plugin = this.backend.restartPlugin;
    const status = plugin ? await plugin.status() : null;
    // The work that may be interrupted; stays null for an app without the plugin
    let mark: string | null = null;
    if (status) {
      mark = await this.confirmWork(status);
      if (mark === null) return;
    }
    const progress = (p: { downloaded: number; total: number | null }) => {
      if (this.state.kind === 'downloading') this.state = { kind: 'downloading', ...p };
    };
    // A download that is held can be lost before the install: it is then done again
    for (let again = 2; ; again--) {
      this.state = { kind: 'downloading', downloaded: 0, total: null };
      // Without the plugin there is nothing to do between the two
      const steps = mark !== null && this.backend.installAndroid !== undefined;
      const held = steps && ((await this.backend.downloadAndroid?.(url, progress)) ?? false);
      if (plugin && mark !== null) {
        // Asks about work that started during the download
        mark = await this.prepareConfirmed(plugin, mark);
        if (mark === null) {
          this.state = available;
          return;
        }
      }
      if (!held) {
        await this.backend.downloadAndInstallAndroid(url, progress);
        break;
      }
      this.state = { kind: 'installing' };
      if (await this.backend.installAndroid!()) break;
      if (again === 0) throw new Error('インストールできませんでした');
    }
    this.state = { kind: 'installing' };
    if (plugin && mark !== null) {
      // Work started since `prepare` answers 'confirm': the install can no longer be held back and nothing is
      // interrupted unasked, so what `prepare` saved stays, as it does when this fails. Not awaited, so that the button
      // comes back as fast as without the plugin
      void plugin.prepare(mark).catch((e) => console.warn('update restart: cannot save again:', e));
    }
    // The app cannot tell that the install was cancelled: bring the button back
    setTimeout(() => {
      if (this.state.kind === 'installing') this.state = available;
    }, 4000);
  }
}
