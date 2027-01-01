import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  android: false,
  tauri: false,
  invoke: vi.fn(),
  check: vi.fn(),
  relaunch: vi.fn(),
  openUrl: vi.fn(),
  getVersion: vi.fn(),
  channels: [] as { onmessage: ((p: unknown) => void) | null }[],
}));
vi.mock('../core/platform', () => ({ isAndroid: () => mocks.android, isTauri: () => mocks.tauri }));
vi.mock('@tauri-apps/api/core', () => ({
  invoke: (...a: unknown[]) => mocks.invoke(...a),
  Channel: class {
    onmessage: ((p: unknown) => void) | null = null;
    constructor() {
      mocks.channels.push(this);
    }
  },
}));
vi.mock('@tauri-apps/api/app', () => ({ getVersion: mocks.getVersion }));
vi.mock('@tauri-apps/plugin-updater', () => ({ check: mocks.check }));
vi.mock('@tauri-apps/plugin-process', () => ({ relaunch: mocks.relaunch }));
vi.mock('@tauri-apps/plugin-opener', () => ({ openUrl: mocks.openUrl }));

import { createGithubUpdateBackend, createGithubUpdater, latestApiUrl, releasesUrl } from './githubBackend';

const REPO = '3pino/sample';

beforeEach(() => {
  mocks.android = false;
  mocks.tauri = false;
  mocks.channels.length = 0;
  for (const m of [mocks.invoke, mocks.check, mocks.relaunch, mocks.openUrl, mocks.getVersion]) m.mockReset();
});
afterEach(() => vi.unstubAllGlobals());

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

describe('createGithubUpdateBackend', () => {
  it('アドレスは、リポジトリから作る', () => {
    expect(releasesUrl(REPO)).toBe('https://github.com/3pino/sample/releases/latest');
    expect(latestApiUrl(REPO)).toBe('https://api.github.com/repos/3pino/sample/releases/latest');
  });

  it('owner/name の形でない repo は作れない', () => {
    for (const bad of ['', 'sample', '3pino/', '/sample', '3pino/sample/x', '3pino/a b', '3pino/a@b']) {
      expect(() => createGithubUpdateBackend({ repo: bad })).toThrow('owner/name');
    }
  });

  it('kind は、既定では Android かどうか。アプリが差し替えてもよい', () => {
    expect(createGithubUpdateBackend({ repo: REPO }).kind()).toBe('desktop');
    mocks.android = true;
    expect(createGithubUpdateBackend({ repo: REPO }).kind()).toBe('android');
    expect(createGithubUpdateBackend({ repo: REPO, kind: () => 'none' }).kind()).toBe('none');
  });

  it('デスクトップの仕組み。版・確認（キャッシュを使わない）・起動し直し・リリースページ', async () => {
    const b = createGithubUpdateBackend({ repo: REPO });
    mocks.getVersion.mockResolvedValue('0.1.0');
    expect(await b.version()).toBe('0.1.0');
    mocks.check.mockResolvedValue(undefined);
    expect(await b.checkDesktop()).toBeNull();
    const update = { version: '0.2.0' };
    mocks.check.mockResolvedValue(update);
    expect(await b.checkDesktop()).toBe(update);
    expect(mocks.check).toHaveBeenLastCalledWith({ headers: { 'Cache-Control': 'no-cache' } });
    await b.relaunch();
    expect(mocks.relaunch).toHaveBeenCalledOnce();
    await b.openReleasePage();
    expect(mocks.openUrl).toHaveBeenCalledWith('https://github.com/3pino/sample/releases/latest');
  });

  it('Android の口は、Android 以外では断る', async () => {
    const b = createGithubUpdateBackend({ repo: REPO });
    await expect(b.fetchLatestAndroid()).rejects.toThrow('Android');
    await expect(b.canInstallAndroid()).rejects.toThrow('Android');
    await expect(b.openInstallSettings()).rejects.toThrow('Android');
    await expect(b.downloadAndInstallAndroid('u', () => {})).rejects.toThrow('Android');
    await expect(b.downloadAndroid!('u', () => {})).rejects.toThrow('Android');
    await expect(b.installAndroid!()).rejects.toThrow('Android');
    expect(mocks.invoke).not.toHaveBeenCalled();
  });

  it('writes a failed update to the diagnostic log, inside Tauri only', async () => {
    const b = createGithubUpdateBackend({ repo: REPO });
    const line = 'update-failed stage=check kind=network';
    b.recordFailure!(line);
    mocks.tauri = true;
    // An app without the diag plugin rejects this, which must not matter
    mocks.invoke.mockRejectedValue('plugin diag not found');
    b.recordFailure!(line);
    await vi.waitFor(() => expect(mocks.invoke).toHaveBeenCalled());
    expect(mocks.invoke.mock.calls).toEqual([['plugin:diag|diag_write_batch', { entries: [{ level: 'warn', scope: 'update', message: line }] }]]);
  });
});

describe('createGithubUpdateBackend（Android）', () => {
  beforeEach(() => {
    mocks.android = true;
  });

  it('最新のリリースは GitHub の API から（キャッシュを使わない）', async () => {
    const fetchMock = vi.fn(async () => json({ tag_name: 'v0.2.0', body: 'x', assets: [] }));
    vi.stubGlobal('fetch', fetchMock);
    const rel = await createGithubUpdateBackend({ repo: REPO }).fetchLatestAndroid();
    expect(rel.tag_name).toBe('v0.2.0');
    expect(fetchMock).toHaveBeenCalledWith(latestApiUrl(REPO), expect.objectContaining({ cache: 'no-store' }));
    expect(mocks.invoke).not.toHaveBeenCalled();
  });

  it('リリースが無い・API が使えないときは、理由の文を投げる', async () => {
    const b = createGithubUpdateBackend({ repo: REPO });
    vi.stubGlobal('fetch', vi.fn(async () => json({}, 404)));
    await expect(b.fetchLatestAndroid()).rejects.toThrow('リリースが見つかりません');
    vi.stubGlobal('fetch', vi.fn(async () => json({}, 503)));
    await expect(b.fetchLatestAndroid()).rejects.toThrow('GitHub に接続できません');
    await expect(b.fetchLatestAndroid()).rejects.toHaveProperty('status', 503);
    expect(mocks.invoke).not.toHaveBeenCalled();
  });

  it.each([403, 429])('API が %i（上限）のときは、デバイス側でタグを読んで、APK のアドレスを組み立てる', async (status) => {
    vi.stubGlobal('fetch', vi.fn(async () => json({}, status)));
    mocks.invoke.mockResolvedValue({ tag: 'v1.2.3' });
    const rel = await createGithubUpdateBackend({ repo: REPO }).fetchLatestAndroid();
    expect(mocks.invoke).toHaveBeenCalledWith('plugin:apk-updater|latest_tag');
    expect(rel).toEqual({
      tag_name: 'v1.2.3',
      body: null,
      assets: [{ name: 'sample_1.2.3_android-arm64.apk', browser_download_url: 'https://github.com/3pino/sample/releases/download/v1.2.3/sample_1.2.3_android-arm64.apk' }],
    });
  });

  it('つながらないときも、同じ切り替え。APK の名前はアプリが決めてもよい', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new TypeError('network'))));
    mocks.invoke.mockResolvedValue({ tag: 'v2.0.0' });
    const rel = await createGithubUpdateBackend({ repo: REPO, apkName: (v) => `app-${v}.apk` }).fetchLatestAndroid();
    expect(rel.assets[0].name).toBe('app-2.0.0.apk');
  });

  it('入れる許可・設定画面は、apk-updater のコマンドで呼ぶ', async () => {
    const b = createGithubUpdateBackend({ repo: REPO });
    mocks.invoke.mockResolvedValueOnce({ granted: false });
    expect(await b.canInstallAndroid()).toBe(false);
    expect(mocks.invoke).toHaveBeenLastCalledWith('plugin:apk-updater|can_install');
    await b.openInstallSettings();
    expect(mocks.invoke).toHaveBeenLastCalledWith('plugin:apk-updater|open_install_settings');
  });

  it('取得 → インストーラーへは 1 回の呼び出し。進みは channel で受ける', async () => {
    const seen: unknown[] = [];
    mocks.invoke.mockImplementation(async (cmd: string) => {
      if (cmd === 'plugin:apk-updater|download_and_install') mocks.channels[0].onmessage?.({ downloaded: 5, total: 10 });
    });
    const url = 'https://github.com/3pino/sample/releases/download/v1/a.apk';
    await createGithubUpdateBackend({ repo: REPO }).downloadAndInstallAndroid(url, (p) => seen.push(p));
    expect(mocks.invoke).toHaveBeenCalledTimes(1);
    expect(mocks.invoke).toHaveBeenCalledWith('plugin:apk-updater|download_and_install', expect.objectContaining({ url }));
    expect(seen).toEqual([{ downloaded: 5, total: 10 }]);
  });

  it('downloads and installs apart only when apk-updater can', async () => {
    const b = createGithubUpdateBackend({ repo: REPO });
    const url = 'https://github.com/3pino/sample/releases/download/v1/a.apk';
    // An apk-updater without `download`
    mocks.invoke.mockResolvedValueOnce({ granted: true });
    await b.canInstallAndroid();
    expect(await b.downloadAndroid!(url, () => {})).toBe(false);
    expect(mocks.invoke).toHaveBeenCalledTimes(1);

    mocks.invoke
      .mockResolvedValueOnce({ granted: true, split: true })
      .mockResolvedValueOnce({ ready: true })
      .mockResolvedValueOnce({ via: 'installer' })
      .mockResolvedValueOnce({ again: true });
    await b.canInstallAndroid();
    expect(await b.downloadAndroid!(url, () => {})).toBe(true);
    expect(mocks.invoke).toHaveBeenLastCalledWith('plugin:apk-updater|download', expect.objectContaining({ url }));
    expect(await b.installAndroid!()).toBe(true);
    expect(mocks.invoke).toHaveBeenLastCalledWith('plugin:apk-updater|install');
    expect(await b.installAndroid!()).toBe(false);
  });
});

describe('createGithubUpdater', () => {
  it('defaults supported to isTauri() and allows an explicit override', async () => {
    expect(createGithubUpdater({ repo: REPO }).supported).toBe(false);
    mocks.tauri = true;
    const u = createGithubUpdater({ repo: REPO });
    expect(u.supported).toBe(true);
    mocks.getVersion.mockResolvedValue('0.1.0');
    mocks.check.mockResolvedValue(undefined);
    await u.check();
    expect(u.state.kind).toBe('latest');
    expect(createGithubUpdater({ repo: REPO }, false).supported).toBe(false);
  });
});
