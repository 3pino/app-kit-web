import { describe, expect, it, vi } from 'vitest';
import { Updater, type UpdateBackend } from './updater.svelte';
import type { DesktopUpdate } from './types';

// 仕組みの口を偽物にして、状態の機械（確認・取得・許可・インストール）を見る
function fakeDesktop(version: string, log: string[]): DesktopUpdate {
  return {
    version,
    body: 'notes',
    async downloadAndInstall(on) {
      log.push('download');
      on({ event: 'Started', data: { contentLength: 10 } });
      on({ event: 'Progress', data: { chunkLength: 10 } });
      on({ event: 'Finished' });
    },
    async close() {
      log.push('close');
    },
  };
}

function backend(over: Partial<UpdateBackend> & { log?: string[] } = {}): UpdateBackend {
  const log = over.log ?? [];
  return {
    kind: () => 'desktop',
    version: async () => '1.0.0',
    checkDesktop: async () => fakeDesktop('1.1.0', log),
    relaunch: async () => {
      log.push('relaunch');
    },
    fetchLatestAndroid: async () => ({ tag_name: 'v1.1.0', body: 'n', assets: [{ name: 'app-arm64.apk', browser_download_url: 'u' }] }),
    canInstallAndroid: async () => true,
    openInstallSettings: async () => {
      log.push('settings');
    },
    downloadAndInstallAndroid: async (url, p) => {
      log.push(`apk:${url}`);
      p({ downloaded: 1, total: 2 });
    },
    openReleasePage: async () => {},
    ...over,
  };
}

describe('Updater（状態の機械）', () => {
  it('対応していなければ、何もしない', async () => {
    const u = new Updater(backend(), false);
    await u.check();
    expect(u.state.kind).toBe('idle');
  });

  it('デスクトップ: 新しい版が無ければ latest、あれば available（確認だけなら取得しない）', async () => {
    const log: string[] = [];
    const none = new Updater(backend({ checkDesktop: async () => null }), true);
    await none.check();
    expect(none.state.kind).toBe('latest');

    const u = new Updater(backend({ log }), true);
    await u.check();
    expect(u.state).toEqual({ kind: 'available', version: '1.1.0', notes: 'notes' });
    expect(log).toEqual(['close']);
  });

  it('デスクトップ: install は最新を確認してから取得し、起動し直す', async () => {
    const log: string[] = [];
    const u = new Updater(backend({ log }), true);
    await u.check();
    await u.install();
    expect(log).toEqual(['close', 'download', 'relaunch', 'close']);
    expect(u.state.kind).toBe('installing');
  });

  it('Android: 許可が無ければ permission にして、許可の画面を開く', async () => {
    const log: string[] = [];
    const u = new Updater(backend({ kind: () => 'android', canInstallAndroid: async () => false, log }), true);
    await u.check();
    expect(u.state.kind).toBe('available');
    await u.install();
    expect(u.state.kind).toBe('permission');
    expect(log).toEqual(['settings']);
  });

  it('Android: 許可があれば APK を取り、進みを出す', async () => {
    const log: string[] = [];
    const u = new Updater(backend({ kind: () => 'android', log }), true);
    await u.check();
    await u.install();
    expect(log).toEqual(['apk:u']);
    expect(u.state.kind).toBe('installing');
  });

  it('Android: 今の版と同じか古い最新なら latest（APK は取らない）', async () => {
    const log: string[] = [];
    const u = new Updater(
      backend({ kind: () => 'android', version: async () => '1.1.0', log }),
      true,
    );
    await u.check();
    expect(u.state.kind).toBe('latest');
    expect(log).toEqual([]);
  });

  it('確認が失敗したら、quiet なら idle、そうでなければ error。画面には決まった文を出し、原因はログに残す', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    // The desktop updater rejects with a string
    const cause = 'error sending request for url (https://example.invalid/latest.json)';
    const fail = backend({ checkDesktop: async () => { throw cause; } });
    const quiet = new Updater(fail, true);
    await quiet.check({ quiet: true });
    expect(quiet.state.kind).toBe('idle');
    const loud = new Updater(fail, true);
    await loud.check();
    expect(loud.state).toEqual({
      kind: 'error',
      message: 'アップデートを確認できませんでした。インターネット接続を確認して、しばらくしてからお試しください',
    });
    expect(warn.mock.calls).toEqual([
      ['update check failed:', cause],
      ['update check failed:', cause],
    ]);
    warn.mockRestore();
  });

  it('records the stage and the kind of a failed check or download', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const recordFailure = vi.fn();
    const offline = backend({ checkDesktop: async () => { throw 'error sending request for url (u)'; }, recordFailure });
    await new Updater(offline, true).check({ quiet: true });

    const broken: DesktopUpdate = {
      ...fakeDesktop('1.1.0', []),
      downloadAndInstall: async () => {
        throw '`Download request failed with status: 404 Not Found`';
      },
    };
    const u = new Updater(backend({ checkDesktop: async () => broken, recordFailure }), true);
    await u.check();
    await u.install();
    expect(recordFailure.mock.calls).toEqual([
      ['update-failed stage=check kind=network'],
      ['update-failed stage=download kind=http status=404'],
    ]);
    warn.mockRestore();
  });

  it('Android: APK が無ければ、確認の失敗にする', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const u = new Updater(
      backend({ kind: () => 'android', fetchLatestAndroid: async () => ({ tag_name: 'v2.0.0', body: null, assets: [] }) }),
      true,
    );
    await u.check();
    expect(u.state.kind).toBe('error'); // quiet でないので error
    expect(String(warn.mock.calls[0]?.[1])).toContain('v2.0.0 に APK がありません');
    warn.mockRestore();
  });
});
