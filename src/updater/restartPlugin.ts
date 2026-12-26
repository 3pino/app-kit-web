// The commands of tauri-plugin-update-restart (3pino/tauri-kit) that the app's update button uses. Registering work
// and saving and restoring are in core/updateRestart. Android has `status` and `prepare` only.
import { invokeNative } from '../core/nativeInvoke';
import { osName } from '../core/platform';
import type { DesktopDownloadEvent } from './types';

const PLUGIN = 'update-restart';

/** The work in progress. `mark` confirms interrupting it, and nothing that starts later */
export type UpdateStatus = { work: { kind: string; label: string }[]; mark: string };

export type PrepareOutcome = { result: 'ready' | 'busy' } | { result: 'confirm'; status: UpdateStatus };

export type InstallOutcome = { result: 'installed' | 'cancelled' } | { result: 'confirm'; status: UpdateStatus };

export type RestartOutcome = { result: 'restarting' | 'busy' } | { result: 'deferred' | 'confirm'; status: UpdateStatus };

export type RestartPlugin = {
  /** Windows installs with the updater's installer, Linux with `installDeb` */
  os(): 'windows' | 'linux';
  /** null: the app does not have the plugin */
  status(): Promise<UpdateStatus | null>;
  /** Saves and interrupts, before the installer quits the app (Android: before the install replaces it) */
  prepare(confirmed: string): Promise<PrepareOutcome>;
  /** The installer did not start after `prepare`: saves again and restarts */
  abort(): Promise<void>;
  /** Saves and restarts */
  restart(confirmed: string): Promise<RestartOutcome>;
  /** Linux: downloads and verifies the deb of the updater's `Update` `rid`; returns the resource of the deb */
  downloadDeb(rid: number, onEvent: (ev: DesktopDownloadEvent) => void): Promise<number>;
  /** Linux: installs that deb (asks for the password) */
  installDeb(rid: number, confirmed: string): Promise<InstallOutcome>;
  /** Releases the deb */
  close(rid: number): Promise<void>;
};

export const tauriRestartPlugin: RestartPlugin = {
  os: () => (osName() === 'windows' ? 'windows' : 'linux'),
  async status() {
    try {
      const status = await invokeNative<UpdateStatus>(PLUGIN, 'status');
      return Array.isArray(status?.work) ? status : null;
    } catch {
      // Not registered, or not permitted
      return null;
    }
  },
  prepare: (confirmed) => invokeNative(PLUGIN, 'prepare', { confirmed }),
  abort: () => invokeNative(PLUGIN, 'abort'),
  restart: (confirmed) => invokeNative(PLUGIN, 'restart', { confirmed }),
  async downloadDeb(rid, onEvent) {
    const { Channel } = await import('@tauri-apps/api/core');
    const channel = new Channel<DesktopDownloadEvent>();
    channel.onmessage = onEvent;
    return invokeNative<number>(PLUGIN, 'download_deb', { rid, onEvent: channel });
  },
  installDeb: (rid, confirmed) => invokeNative(PLUGIN, 'install_deb', { rid, confirmed }),
  async close(rid) {
    const { Resource } = await import('@tauri-apps/api/core');
    await new Resource(rid).close();
  },
};
