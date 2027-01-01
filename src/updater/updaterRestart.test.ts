import { describe, expect, it, vi } from 'vitest';
import { Shell } from '../shell/shell.svelte';
import { TabUi } from '../shell/tabUi.svelte';
import { Updater, type UpdateBackend, type UpdateConfirm } from './updater.svelte';
import type { RestartPlugin, UpdateStatus } from './restartPlugin';
import type { DesktopUpdate } from './types';

// The update button with tauri-plugin-update-restart: the plugin, the updater's `Update` and the dialog are fakes

const idle: UpdateStatus = { work: [], mark: 'a:0' };
const DOWNLOAD_FAILED = 'ダウンロードできませんでした。インターネット接続を確認して、しばらくしてからお試しください';
const UPDATE_FAILED = 'アップデートできませんでした';
const busy = (mark: string, ...labels: string[]): UpdateStatus => ({ work: labels.map((label) => ({ kind: label, label })), mark });

type Options = {
  os?: 'windows' | 'linux' | 'android';
  status?: UpdateStatus | null;
  plugin?: Partial<RestartPlugin>;
  update?: Partial<DesktopUpdate>;
  backend?: Partial<UpdateBackend>;
  confirm?: UpdateConfirm;
};

function setup(options: Options = {}) {
  const log: string[] = [];
  const status = options.status === undefined ? idle : options.status;
  const plugin: RestartPlugin = {
    os: () => (options.os === 'windows' ? 'windows' : 'linux'),
    status: async () => (log.push('status'), status),
    prepare: async (mark) => (log.push(`prepare ${mark}`), { result: 'ready' }),
    abort: async () => void log.push('abort'),
    restart: async (mark) => (log.push(`restart ${mark}`), { result: 'restarting' }),
    downloadDeb: async (rid, on) => {
      log.push(`download_deb ${rid}`);
      on({ event: 'Started', data: { contentLength: 10 } });
      on({ event: 'Progress', data: { chunkLength: 10 } });
      on({ event: 'Finished' });
      return 7;
    },
    installDeb: async (rid, mark) => (log.push(`install_deb ${rid} ${mark}`), { result: 'installed' }),
    close: async (rid) => void log.push(`close_deb ${rid}`),
    ...options.plugin,
  };
  const update: DesktopUpdate = {
    version: '1.1.0',
    body: 'notes',
    rid: 3,
    download: async () => void log.push('download'),
    install: async () => void log.push('install'),
    downloadAndInstall: async () => void log.push('downloadAndInstall'),
    close: async () => {},
    ...options.update,
  };
  const backend: UpdateBackend = {
    kind: () => (options.os === 'android' ? 'android' : 'desktop'),
    version: async () => '1.0.0',
    checkDesktop: async () => update,
    relaunch: async () => void log.push('relaunch'),
    fetchLatestAndroid: async () => ({ tag_name: 'v1.1.0', body: 'notes', assets: [{ name: 'app-arm64.apk', browser_download_url: 'u' }] }),
    canInstallAndroid: async () => true,
    openInstallSettings: async () => void log.push('settings'),
    downloadAndInstallAndroid: async () => void log.push('download_and_install'),
    openReleasePage: async () => {},
    restartPlugin: plugin,
    ...options.backend,
  };
  const confirm = vi.fn(options.confirm ?? (async () => (log.push('confirm'), true)));
  const updater = new Updater(backend, true, { confirm });
  const install = async () => {
    await updater.check();
    await updater.install();
  };
  return { log, updater, confirm, install };
}

const available = { kind: 'available', version: '1.1.0', notes: 'notes' };

describe('Updater with tauri-plugin-update-restart', () => {
  it('works as before for an app without the plugin', async () => {
    const { log, confirm, install } = setup({ status: null });
    await install();
    expect(log).toEqual(['status', 'downloadAndInstall', 'relaunch']);
    expect(confirm).not.toHaveBeenCalled();
  });

  it('does not ask the plugin while only checking', async () => {
    const { log, updater } = setup();
    await updater.check();
    expect(log).toEqual([]);
  });

  it('Linux: downloads the deb, installs it, then saves and restarts, without asking when there is no work', async () => {
    const { log, updater, confirm, install } = setup();
    await install();
    expect(log).toEqual(['status', 'download_deb 3', 'install_deb 7 a:0', 'close_deb 7', 'restart a:0']);
    expect(confirm).not.toHaveBeenCalled();
    expect(updater.state).toEqual({ kind: 'installing' });
  });

  it('Windows: downloads, saves, then runs the installer', async () => {
    const { log, updater, install } = setup({ os: 'windows' });
    await install();
    expect(log).toEqual(['status', 'download', 'prepare a:0', 'install']);
    expect(updater.state).toEqual({ kind: 'installing' });
  });

  it('asks before downloading while work is in progress, naming each on its own line', async () => {
    const { log, confirm, install } = setup({ status: busy('a:2', '通話中', '送信中') });
    await install();
    expect(confirm).toHaveBeenCalledExactlyOnceWith({ title: '中断して更新しますか？', body: '通話中\n送信中', okLabel: '更新' });
    expect(log).toEqual(['status', 'confirm', 'download_deb 3', 'install_deb 7 a:2', 'close_deb 7', 'restart a:2']);
  });

  it('asks with the dialog of a TabUi', async () => {
    const ui = new TabUi<'home'>('home');
    const { updater } = setup({ status: busy('a:1', '通話中') });
    updater.confirm = ui.confirm;
    await updater.check();
    const installing = updater.install();
    await vi.waitFor(() => expect(ui.shell.confirmReq).toMatchObject({ title: '中断して更新しますか？', body: '通話中', okLabel: '更新' }));
    ui.shell.confirmReq!.resolve(false);
    await installing;
    expect(updater.state).toEqual(available);
  });

  it('asks with the `confirm` of a Shell passed as is', async () => {
    const shell = new Shell();
    const { updater } = setup({ status: busy('a:1', '通話中') });
    updater.confirm = shell.confirm;
    await updater.check();
    const installing = updater.install();
    await vi.waitFor(() => expect(shell.confirmReq?.body).toBe('通話中'));
    shell.confirmReq!.resolve(false);
    await installing;
    expect(updater.state).toEqual(available);
  });

  it('does nothing when the user cancels', async () => {
    const { log, updater, install } = setup({ status: busy('a:1', '通話中'), confirm: async () => false });
    await install();
    expect(log).toEqual(['status']);
    expect(updater.state).toEqual(available);
  });

  it('Windows: asks again about work that started during the download', async () => {
    const prepare = vi
      .fn<RestartPlugin['prepare']>()
      .mockResolvedValueOnce({ result: 'confirm', status: busy('a:5', '送信中') })
      .mockResolvedValueOnce({ result: 'ready' });
    const { log, confirm, install } = setup({ os: 'windows', plugin: { prepare } });
    await install();
    expect(confirm).toHaveBeenCalledOnce();
    expect(prepare.mock.calls).toEqual([['a:0'], ['a:5']]);
    expect(log).toEqual(['status', 'download', 'confirm', 'install']);
  });

  it('Windows: does not install when the second question is cancelled', async () => {
    const { log, updater, install } = setup({
      os: 'windows',
      plugin: { prepare: async () => ({ result: 'confirm', status: busy('a:5', '送信中') }) },
      confirm: async () => false,
    });
    await install();
    expect(log).toEqual(['status', 'download']);
    expect(updater.state).toEqual(available);
  });

  it('Windows: restarts as before when the installer does not start', async () => {
    const { log, updater, install } = setup({
      os: 'windows',
      update: {
        install: async () => {
          throw new Error('cancelled by the user');
        },
      },
    });
    await install();
    expect(log).toEqual(['status', 'download', 'prepare a:0', 'abort']);
    expect(updater.state).toEqual({ kind: 'error', message: UPDATE_FAILED });
  });

  it('Windows: does not run the installer when the app cannot save', async () => {
    const recordFailure = vi.fn();
    const { log, updater, install } = setup({
      os: 'windows',
      backend: { recordFailure },
      plugin: {
        prepare: async () => {
          throw new Error('cannot save what must not be lost');
        },
      },
    });
    await install();
    expect(log).toEqual(['status', 'download']);
    expect(updater.state).toEqual({ kind: 'error', message: 'cannot save what must not be lost', unsaved: true });
    expect(recordFailure.mock.calls).toEqual([['update-failed stage=install kind=save']]);
  });

  it('Linux: a dismissed password prompt changes nothing', async () => {
    const { log, updater, install } = setup({ plugin: { installDeb: async () => ({ result: 'cancelled' }) } });
    await install();
    expect(log).toEqual(['status', 'download_deb 3', 'close_deb 7']);
    expect(updater.state).toEqual(available);
  });

  it('Linux: does not restart when dpkg fails', async () => {
    const recordFailure = vi.fn();
    const { log, updater, install } = setup({
      backend: { recordFailure },
      plugin: {
        installDeb: async () => {
          throw 'dpkg failed: x';
        },
      },
    });
    await install();
    expect(log).toEqual(['status', 'download_deb 3', 'close_deb 7']);
    expect(updater.state).toEqual({ kind: 'error', message: UPDATE_FAILED });
    expect(recordFailure.mock.calls).toEqual([['update-failed stage=install kind=install']]);
  });

  it('Linux: asks again before the password prompt about work that started during the download', async () => {
    const installDeb = vi
      .fn<RestartPlugin['installDeb']>()
      .mockResolvedValueOnce({ result: 'confirm', status: busy('a:5', '転送中') })
      .mockResolvedValueOnce({ result: 'installed' });
    const { log, install } = setup({ plugin: { installDeb } });
    await install();
    expect(installDeb.mock.calls).toEqual([[7, 'a:0'], [7, 'a:5']]);
    expect(log).toEqual(['status', 'download_deb 3', 'confirm', 'close_deb 7', 'restart a:5']);
  });

  it('Linux: runs what the app does after the install before restarting, also when that fails', async () => {
    const log: string[] = [];
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { updater, install } = setup({
      plugin: {
        installDeb: async () => (log.push('install_deb'), { result: 'installed' }),
        restart: async () => (log.push('restart'), { result: 'restarting' }),
      },
      backend: {
        afterInstall: async () => {
          log.push('after');
          throw new Error('no fcitx5');
        },
      },
    });
    await install();
    expect(log).toEqual(['install_deb', 'after', 'restart']);
    expect(updater.state).toEqual({ kind: 'installing' });
    warn.mockRestore();
  });

  it('Linux: leaves the restart to the app when work started during the password prompt', async () => {
    const { updater, confirm, install } = setup({
      plugin: { restart: async () => ({ result: 'deferred', status: busy('a:5', '通話中') }) },
    });
    await install();
    expect(confirm).not.toHaveBeenCalled();
    expect(updater.state).toEqual({ kind: 'installing' });
  });

  it.each([
    ['windows', { update: { download: async () => Promise.reject(new Error('offline')) } }],
    ['linux', { plugin: { downloadDeb: async () => Promise.reject(new Error('offline')) } }],
  ] as const)('%s: a failed download saves and installs nothing', async (os, failing) => {
    const { log, updater, install } = setup({ os, ...failing });
    await install();
    expect(log).toEqual(['status']);
    expect(updater.state).toEqual({ kind: 'error', message: DOWNLOAD_FAILED });
  });

  it('Linux: does not install when the second question is cancelled', async () => {
    const { log, updater, install } = setup({
      plugin: { installDeb: async () => ({ result: 'confirm', status: busy('a:5', '送信中') }) },
      confirm: async () => false,
    });
    await install();
    expect(log).toEqual(['status', 'download_deb 3', 'close_deb 7']);
    expect(updater.state).toEqual(available);
  });

  it('Linux: shows the error when the app cannot save before restarting', async () => {
    const { updater, install } = setup({
      plugin: { restart: async () => Promise.reject('cannot save what must not be lost') },
    });
    await install();
    expect(updater.state).toEqual({ kind: 'error', message: 'cannot save what must not be lost', unsaved: true });
  });

  it.each([
    ['windows', { prepare: async () => ({ result: 'busy' as const }) }],
    ['linux', { restart: async () => ({ result: 'busy' as const }) }],
  ] as const)('%s: the button comes back when the app is already quitting', async (os, plugin) => {
    const { log, updater, confirm, install } = setup({ os, plugin });
    await install();
    expect(log).not.toContain('install');
    expect(confirm).not.toHaveBeenCalled();
    expect(updater.state).toEqual(available);
  });

  it('asks before restarting when the plugin does', async () => {
    const restart = vi
      .fn<RestartPlugin['restart']>()
      .mockResolvedValueOnce({ result: 'confirm', status: busy('a:5', '通話中') })
      .mockResolvedValueOnce({ result: 'restarting' });
    const { confirm, install } = setup({ plugin: { restart } });
    await install();
    expect(confirm).toHaveBeenCalledOnce();
    expect(restart.mock.calls).toEqual([['a:0'], ['a:5']]);
  });

  it('does not interrupt work without a way to ask', async () => {
    const { log, updater } = setup({ status: busy('a:1', '通話中') });
    updater.confirm = undefined;
    await updater.check();
    await updater.install();
    expect(log).toEqual(['status']);
    expect(updater.state.kind).toBe('error');
  });

  it('a second press while the question is open does nothing', async () => {
    let answer!: (ok: boolean) => void;
    const { log, updater, confirm } = setup({
      status: busy('a:1', '通話中'),
      confirm: () => new Promise((resolve) => (answer = resolve)),
    });
    await updater.check();
    const first = updater.install();
    await vi.waitFor(() => expect(confirm).toHaveBeenCalled());
    await updater.install();
    await updater.check();
    answer(false);
    await first;
    expect(log).toEqual(['status']);
    expect(updater.state).toEqual(available);
  });
});

// Downloading and installing as one command (no `downloadAndroid`), and the install replaces the app while it runs
describe('Updater with tauri-plugin-update-restart on Android', () => {
  const android = (options: Options = {}) => setup({ os: 'android', ...options });
  const installing = { kind: 'installing' };

  it('works as before for an app without the plugin', async () => {
    const { log, updater, confirm, install } = android({ status: null });
    await install();
    expect(log).toEqual(['status', 'download_and_install']);
    expect(confirm).not.toHaveBeenCalled();
    expect(updater.state).toEqual(installing);
  });

  it('saves, downloads and installs, then saves again, without asking when there is no work', async () => {
    const { log, updater, confirm, install } = android();
    await install();
    expect(log).toEqual(['status', 'prepare a:0', 'download_and_install', 'prepare a:0']);
    expect(confirm).not.toHaveBeenCalled();
    expect(updater.state).toEqual(installing);
  });

  it('asks before saving while work is in progress', async () => {
    const { log, confirm, install } = android({ status: busy('a:2', '通話中', '送信中') });
    await install();
    expect(confirm).toHaveBeenCalledExactlyOnceWith({ title: '中断して更新しますか？', body: '通話中\n送信中', okLabel: '更新' });
    expect(log).toEqual(['status', 'confirm', 'prepare a:2', 'download_and_install', 'prepare a:2']);
  });

  it('does nothing when the user cancels', async () => {
    const { log, updater, install } = android({ status: busy('a:1', '通話中'), confirm: async () => false });
    await install();
    expect(log).toEqual(['status']);
    expect(updater.state).toEqual(available);
  });

  it('asks again about work that started while saving, and saves that before downloading', async () => {
    const prepare = vi
      .fn<RestartPlugin['prepare']>()
      .mockResolvedValueOnce({ result: 'confirm', status: busy('a:5', '送信中') })
      .mockResolvedValue({ result: 'ready' });
    const { log, confirm, install } = android({ plugin: { prepare } });
    await install();
    expect(confirm).toHaveBeenCalledOnce();
    expect(prepare.mock.calls).toEqual([['a:0'], ['a:5'], ['a:5']]);
    expect(log).toEqual(['status', 'confirm', 'download_and_install']);
  });

  it.each([
    ['the second question is cancelled', { result: 'confirm' as const, status: busy('a:5', '送信中') }],
    ['the app is already saving for Pinohub', { result: 'busy' as const }],
  ])('downloads nothing when %s', async (_, outcome) => {
    const { log, updater, install } = android({ plugin: { prepare: async () => outcome }, confirm: async () => false });
    await install();
    expect(log).toEqual(['status']);
    expect(updater.state).toEqual(available);
  });

  it('downloads nothing when the app cannot save', async () => {
    const { log, updater, install } = android({
      plugin: { prepare: async () => Promise.reject('cannot save what must not be lost') },
    });
    await install();
    expect(log).toEqual(['status']);
    expect(updater.state).toEqual({ kind: 'error', message: 'cannot save what must not be lost', unsaved: true });
  });

  it('goes through again with the same button once the app can save', async () => {
    const prepare = vi.fn<RestartPlugin['prepare']>().mockRejectedValueOnce('cannot save').mockResolvedValue({ result: 'ready' });
    const { log, updater, install } = android({ plugin: { prepare } });
    await install();
    expect(updater.state).toMatchObject({ kind: 'error', unsaved: true });
    await updater.install();
    expect(log).toEqual(['status', 'status', 'download_and_install']);
    expect(updater.state).toEqual(installing);
  });

  it('a failed download saves no more, and the next press goes through again', async () => {
    const download = vi.fn<UpdateBackend['downloadAndInstallAndroid']>().mockRejectedValueOnce('offline').mockResolvedValue();
    const { log, updater, install } = android({ backend: { downloadAndInstallAndroid: download } });
    await install();
    expect(log).toEqual(['status', 'prepare a:0']);
    expect(updater.state).toEqual({ kind: 'error', message: DOWNLOAD_FAILED });
    await install();
    expect(download).toHaveBeenCalledTimes(2);
    expect(updater.state).toEqual(installing);
  });

  it('neither asks about nor interrupts work that started during the download', async () => {
    const prepare = vi
      .fn<RestartPlugin['prepare']>()
      .mockResolvedValueOnce({ result: 'ready' })
      .mockResolvedValueOnce({ result: 'confirm', status: busy('a:5', '通話中') });
    const { updater, confirm, install } = android({ plugin: { prepare } });
    await install();
    expect(confirm).not.toHaveBeenCalled();
    expect(prepare.mock.calls).toEqual([['a:0'], ['a:0']]);
    expect(updater.state).toEqual(installing);
  });

  it('a failure to save again is not an error of the update', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const prepare = vi.fn<RestartPlugin['prepare']>().mockResolvedValueOnce({ result: 'ready' }).mockRejectedValue('disk full');
    const { updater, install } = android({ plugin: { prepare } });
    await install();
    expect(updater.state).toEqual(installing);
    await vi.waitFor(() => expect(warn).toHaveBeenCalledWith('update restart: cannot save again:', 'disk full'));
    warn.mockRestore();
  });

  // A cancel on the installer's screen, or an install that takes a while: the app cannot tell
  it('the button comes back when nothing replaced the app, also while saving again does not return', async () => {
    vi.useFakeTimers();
    const prepare = vi
      .fn<RestartPlugin['prepare']>()
      .mockResolvedValueOnce({ result: 'ready' })
      .mockReturnValueOnce(new Promise(() => {}))
      .mockResolvedValue({ result: 'ready' });
    const { log, updater, install } = android({ plugin: { prepare } });
    await install();
    expect(updater.state).toEqual(installing);
    await vi.advanceTimersByTimeAsync(4000);
    expect(updater.state).toEqual(available);
    await updater.install();
    expect(log).toEqual(['status', 'download_and_install', 'status', 'download_and_install']);
    vi.useRealTimers();
  });

  it('does not ask the plugin without the permission to install', async () => {
    const { log, updater, install } = android({ backend: { canInstallAndroid: async () => false } });
    await install();
    expect(log).toEqual(['settings']);
    expect(updater.state).toEqual({ kind: 'permission' });
  });
});

// apk-updater with `download` and `install`: what is done during the download is saved
describe('Updater with tauri-plugin-update-restart on Android, downloading before it saves', () => {
  const installing = { kind: 'installing' };

  function split(options: Options = {}, steps: Partial<UpdateBackend> = {}) {
    const made: ReturnType<typeof setup> = setup({
      os: 'android',
      ...options,
      backend: {
        downloadAndroid: async () => (made.log.push('download'), true),
        installAndroid: async () => (made.log.push('install'), true),
        ...steps,
      },
    });
    return made;
  }

  it('downloads, saves, installs, then saves again', async () => {
    const { log, updater, install } = split();
    await install();
    expect(log).toEqual(['status', 'download', 'prepare a:0', 'install', 'prepare a:0']);
    expect(updater.state).toEqual(installing);
  });

  it('asks about work that started during the download, before installing', async () => {
    const prepare = vi
      .fn<RestartPlugin['prepare']>()
      .mockResolvedValueOnce({ result: 'confirm', status: busy('a:5', '通話中') })
      .mockResolvedValue({ result: 'ready' });
    const { log, confirm, install } = split({ plugin: { prepare } });
    await install();
    expect(confirm).toHaveBeenCalledOnce();
    expect(prepare.mock.calls).toEqual([['a:0'], ['a:5'], ['a:5']]);
    expect(log).toEqual(['status', 'download', 'confirm', 'install']);
  });

  it.each([
    ['the question after the download is cancelled', async () => ({ result: 'confirm' as const, status: busy('a:5', '通話中') })],
    ['the app is already saving for Pinohub', async () => ({ result: 'busy' as const })],
  ])('installs nothing when %s', async (_, prepare) => {
    const { log, updater, install } = split({ plugin: { prepare }, confirm: async () => false });
    await install();
    expect(log).toEqual(['status', 'download']);
    expect(updater.state).toEqual(available);
  });

  it('installs nothing when the app cannot save', async () => {
    const { log, updater, install } = split({
      plugin: { prepare: async () => Promise.reject('入力中の内容を保存できません') },
    });
    await install();
    expect(log).toEqual(['status', 'download']);
    expect(updater.state).toEqual({ kind: 'error', message: '入力中の内容を保存できません', unsaved: true });
  });

  it('saves and interrupts nothing when the download fails', async () => {
    const { log, updater, install } = split({}, { downloadAndroid: async () => Promise.reject('offline') });
    await install();
    expect(log).toEqual(['status']);
    expect(updater.state).toEqual({ kind: 'error', message: DOWNLOAD_FAILED });
  });

  it('shows that the install failed, and saves no more', async () => {
    const { log, updater, install } = split({}, { installAndroid: async () => Promise.reject('no installer') });
    await install();
    expect(log).toEqual(['status', 'download', 'prepare a:0']);
    expect(updater.state).toEqual({ kind: 'error', message: UPDATE_FAILED });
  });

  it('saves before it where the two cannot be done apart', async () => {
    const { log, updater, install } = split({}, { downloadAndroid: async () => false });
    await install();
    expect(log).toEqual(['status', 'prepare a:0', 'download_and_install', 'prepare a:0']);
    expect(updater.state).toEqual(installing);
  });

  it('downloads again when what was downloaded is gone', async () => {
    const installAndroid = vi.fn<NonNullable<UpdateBackend['installAndroid']>>().mockResolvedValueOnce(false).mockResolvedValue(true);
    const { log, updater, install } = split({}, { installAndroid });
    await install();
    expect(log).toEqual(['status', 'download', 'prepare a:0', 'download', 'prepare a:0', 'prepare a:0']);
    expect(installAndroid).toHaveBeenCalledTimes(2);
    expect(updater.state).toEqual(installing);
  });

  it('gives up when it is gone each time', async () => {
    const installAndroid = vi.fn(async () => false);
    const { updater, install } = split({}, { installAndroid });
    await install();
    expect(installAndroid).toHaveBeenCalledTimes(3);
    expect(updater.state).toEqual({ kind: 'error', message: UPDATE_FAILED });
  });

  it('is one step for an app without the plugin', async () => {
    const { log, install } = split({ status: null });
    await install();
    expect(log).toEqual(['status', 'download_and_install']);
  });
});
