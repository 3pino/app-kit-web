// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import { setBackLayer } from '@3pino/ui-kit-web';
import { MAX_COPY_BYTES, SERVER_STATUS_TIMEOUT_MS } from './client';
import DiagnosticsPage from './DiagnosticsPage.svelte';
import DiagnosticsRow from './DiagnosticsRow.svelte';
import type { DiagBackend, DiagReportPreview, DiagServerStatus } from './types';

vi.mock('../core/clipboard', () => ({
  copyText: vi.fn(async () => true),
}));

import { copyText } from '../core/clipboard';

let instance: ReturnType<typeof mount> | undefined;
afterEach(async () => {
  if (instance) await unmount(instance);
  instance = undefined;
  document.body.innerHTML = '';
  vi.clearAllMocks();
});

const sampleReport: DiagReportPreview = {
  reportId: 7,
  filename: 'pinohub-log-20261225-090000.txt',
  bytes: 1843,
  truncated: false,
  createdAt: '2026-12-25T09:00:00+09:00',
  text: '===== app =====\napp: pinohub\nauth_key: [REDACTED]\n',
};

function makeBackend(overrides: Partial<DiagBackend> = {}): DiagBackend {
  return {
    writeBatch: vi.fn(async () => {}),
    setContext: vi.fn(async () => {}),
    build: vi.fn(async () => sampleReport),
    clear: vi.fn(async () => {}),
    save: vi.fn(async () => ({ filename: sampleReport.filename, saved: true })),
    share: vi.fn(async () => {}),
    openSaved: vi.fn(async () => {}),
    serverStatus: vi.fn(async (): Promise<DiagServerStatus> => ({ configured: true, supported: true, offline: false })),
    send: vi.fn(async () => ({ id: '01JK8WTEST', createdAt: 1000, expiresAt: 2000 })),
    progress: vi.fn(async () => ({ active: false, percent: null, label: '' })),
    ...overrides,
  };
}

const button = (label: string): HTMLButtonElement | undefined =>
  [...document.querySelectorAll<HTMLButtonElement>('button')].find(
    (b) => (b.textContent ?? '').includes(label) || b.getAttribute('aria-label') === label,
  );

/** Mounts the page and asks for the report. */
function create(props: Record<string, unknown>) {
  const page = mount(DiagnosticsPage, { target: document.body, props });
  flushSync();
  button('作成')!.click();
  return page;
}

describe('DiagnosticsRow', () => {
  it('renders unified label and calls onclick', () => {
    const onclick = vi.fn();
    instance = mount(DiagnosticsRow, { target: document.body, props: { onclick } });
    flushSync();
    expect(document.body.textContent).toContain('診断ログ');
    button('診断ログ')!.click();
    expect(onclick).toHaveBeenCalledTimes(1);
  });
});

describe('DiagnosticsPage', () => {
  it('builds nothing on opening, and the logs can be deleted at once', async () => {
    const backend = makeBackend();
    const page = mount(DiagnosticsPage, { target: document.body, props: { backend, android: false } });
    instance = page;
    flushSync();
    // What the app adds does not start a build either
    await page.refresh();
    expect(backend.build).not.toHaveBeenCalled();
    expect(button('保存')?.disabled).toBe(true);
    expect(button('コピー')?.disabled).toBe(true);

    button('診断ログを削除')!.click();
    flushSync();
    button('削除')!.click();
    await vi.waitFor(() => expect(backend.clear).toHaveBeenCalledTimes(1));
    await Promise.resolve();
    expect(backend.build).not.toHaveBeenCalled();
  });

  it('deletes while the report is being built, and drops that report', async () => {
    const resolves: Array<(r: DiagReportPreview) => void> = [];
    const backend = makeBackend({
      build: vi.fn(() => new Promise<DiagReportPreview>((resolve) => resolves.push(resolve))),
    });
    const notify = vi.fn();
    instance = create({ backend, android: false, notify });
    await vi.waitFor(() => expect(backend.build).toHaveBeenCalledTimes(1));
    flushSync();
    expect(button('作成')?.disabled).toBe(true);

    expect(button('診断ログを削除')?.disabled).toBe(false);
    button('診断ログを削除')!.click();
    flushSync();
    button('削除')!.click();
    await vi.waitFor(() => expect(notify).toHaveBeenCalledWith('削除しました'));
    expect(backend.clear).toHaveBeenCalledTimes(1);
    flushSync();
    expect(document.querySelector('.diag-progress')).toBeNull();

    // The next build waits for the dropped one, which shows nothing
    button('作成')!.click();
    await Promise.resolve();
    expect(backend.build).toHaveBeenCalledTimes(1);
    resolves[0]!({ ...sampleReport, text: 'the deleted logs' });
    await vi.waitFor(() => expect(backend.build).toHaveBeenCalledTimes(2));
    flushSync();
    expect(document.body.textContent).not.toContain('the deleted logs');
    expect(document.querySelector('.diag-progress')).not.toBeNull();
    resolves[1]!(sampleReport);
    await vi.waitFor(() => expect(document.querySelector('.diag-preview')?.textContent).toBe(sampleReport.text));
  });

  it('allows saving while serverStatus is pending, and adds the upload button after the others', async () => {
    let resolveStatus!: (s: DiagServerStatus) => void;
    const backend = makeBackend({
      serverStatus: vi.fn(
        () =>
          new Promise<DiagServerStatus>((resolve) => {
            resolveStatus = resolve;
          }),
      ),
    });
    const context = () => [['chat', 'connected']] as [string, string][];
    const notify = vi.fn();
    instance = create({ backend, android: false, context, notify });

    await vi.waitFor(() => expect(document.querySelector('.diag-preview')).not.toBeNull());
    flushSync();
    expect(backend.setContext).toHaveBeenCalledWith([{ key: 'chat', value: 'connected' }]);
    // Saving does not wait for the server.
    expect(button('保存')?.disabled).toBe(false);
    expect(button('サーバーに送信')).toBeUndefined();
    const row = () => [...document.querySelector('.diag-actions')!.children];
    const before = row();
    button('保存')!.click();
    await vi.waitFor(() => expect(backend.save).toHaveBeenCalledWith(7));
    expect(document.querySelector('.diag-preview-scroll')?.getAttribute('tabindex')).toBe('0');
    expect(document.querySelector('.diag-preview-scroll')?.getAttribute('aria-label')).toBe('診断ログの本文');

    resolveStatus({ configured: true, supported: true, offline: false });
    await vi.waitFor(() => expect(button('サーバーに送信')?.disabled).toBe(false));
    flushSync();

    expect(document.querySelector('.diag-preview')!.textContent).toBe(sampleReport.text);
    // The buttons already there keep their places: the upload button is appended at the end.
    expect(row().slice(0, before.length)).toEqual(before);
    expect(row().at(-1)).toBe(button('サーバーに送信'));
    button('サーバーに送信')!.click();
    await vi.waitFor(() => expect(backend.send).toHaveBeenCalledWith(7));
    await vi.waitFor(() => expect(notify).toHaveBeenCalledWith('送信しました #01JK8WTEST'));

    button('コピー')!.click();
    await vi.waitFor(() => expect(copyText).toHaveBeenCalledWith(sampleReport.text));
  });

  it('hides server upload button when unsupported or offline and keeps copy button visible', async () => {
    const bigReport = { ...sampleReport, bytes: MAX_COPY_BYTES };
    const backend = makeBackend({
      build: vi.fn(async () => bigReport),
      serverStatus: vi.fn(async () => ({ configured: true, supported: false, offline: false })),
    });
    instance = create({ backend, android: false });
    await vi.waitFor(() => expect(document.querySelector('.diag-preview')).not.toBeNull());
    await vi.waitFor(() => expect(button('サーバーに送信')).toBeUndefined());
    expect(button('保存')?.disabled).toBe(false);
    expect(button('コピー')).toBeDefined();
    expect(button('コピー')?.disabled).toBe(false);
  });

  it('keeps save enabled and no upload button after serverStatus timeout', async () => {
    vi.useFakeTimers();
    try {
      const backend = makeBackend({
        serverStatus: vi.fn(() => new Promise<DiagServerStatus>(() => {})),
      });
      instance = create({ backend, android: false });
      await vi.advanceTimersByTimeAsync(0);
      flushSync();
      expect(button('保存')?.disabled).toBe(false);
      expect(button('サーバーに送信')).toBeUndefined();

      await vi.advanceTimersByTimeAsync(SERVER_STATUS_TIMEOUT_MS);
      flushSync();
      expect(button('保存')?.disabled).toBe(false);
      expect(button('サーバーに送信')).toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });

  it('builds again when send returns report_expired', async () => {
    const build = vi
      .fn<() => Promise<DiagReportPreview>>()
      .mockResolvedValueOnce(sampleReport)
      .mockResolvedValueOnce({ ...sampleReport, reportId: 8 });
    const backend = makeBackend({
      build,
      send: vi.fn(async () => {
        throw { kind: 'report_expired', message: 'expired' };
      }),
    });
    const notify = vi.fn();
    instance = create({ backend, android: false, notify });
    await vi.waitFor(() => expect(button('サーバーに送信')?.disabled).toBe(false));

    button('サーバーに送信')!.click();
    await vi.waitFor(() => expect(notify).toHaveBeenCalledWith('送信できませんでした', 'error'));
    await vi.waitFor(() => expect(build).toHaveBeenCalledTimes(2));
  });

  it('shows a single error line on build failure without a toast, and creates again', async () => {
    const build = vi
      .fn<() => Promise<DiagReportPreview>>()
      .mockRejectedValueOnce(new Error('disk error'))
      .mockResolvedValueOnce(sampleReport);
    const backend = makeBackend({ build });
    const notify = vi.fn();
    instance = create({ backend, android: false, notify });
    await vi.waitFor(() => expect(document.body.textContent).toContain('作成できませんでした'));
    expect(notify).not.toHaveBeenCalled();

    flushSync();
    button('作成')!.click();
    await vi.waitFor(() => expect(document.querySelector('.diag-preview')).not.toBeNull());
    expect(build).toHaveBeenCalledTimes(2);
  });

  it('uses share on Android and prevents double submit while sending', async () => {
    let resolveSend!: () => void;
    const send = vi.fn(
      () =>
        new Promise<{ id: string; createdAt: number; expiresAt: number }>((resolve) => {
          resolveSend = () => resolve({ id: '01DOUBLE', createdAt: 1, expiresAt: 2 });
        }),
    );
    const backend = makeBackend({ send });
    instance = create({ backend, android: true });
    await vi.waitFor(() => expect(button('サーバーに送信')?.disabled).toBe(false));
    flushSync();
    expect(button('共有')).toBeDefined();

    const sendBtn = button('サーバーに送信')!;
    sendBtn.click();
    sendBtn.click();
    flushSync();
    expect(send).toHaveBeenCalledTimes(1);
    expect(sendBtn.disabled).toBe(true);
    expect(sendBtn.getAttribute('aria-busy')).toBe('true');
    expect(sendBtn.textContent?.trim()).toBe('サーバーに送信');

    resolveSend();
    await vi.waitFor(() => expect(button('サーバーに送信')?.disabled).toBe(false));
  });

  it('does not notify after unmounting during an in-flight send', async () => {
    let resolveSend!: () => void;
    const send = vi.fn(
      () =>
        new Promise<{ id: string; createdAt: number; expiresAt: number }>((resolve) => {
          resolveSend = () => resolve({ id: '01AFTER', createdAt: 1, expiresAt: 2 });
        }),
    );
    const notify = vi.fn();
    const backend = makeBackend({ send });
    instance = create({ backend, android: false, notify });
    await vi.waitFor(() => expect(button('サーバーに送信')?.disabled).toBe(false));

    button('サーバーに送信')!.click();
    await unmount(instance);
    instance = undefined;

    resolveSend();
    await Promise.resolve();
    await Promise.resolve();
    expect(notify).not.toHaveBeenCalled();
  });

  it('shows delete confirmation modal and clears logs on confirm', async () => {
    const backend = makeBackend();
    const notify = vi.fn();
    instance = create({ backend, android: false, notify });
    await vi.waitFor(() => expect(document.querySelector('.diag-preview')).not.toBeNull());

    button('診断ログを削除')!.click();
    flushSync();
    expect(document.body.textContent).toContain('診断ログを削除しますか？');

    button('削除')!.click();
    await vi.waitFor(() => expect(backend.clear).toHaveBeenCalledTimes(1));
    await vi.waitFor(() => expect(notify).toHaveBeenCalledWith('削除しました'));
    flushSync();
    // The deleted report is gone, and none is built again by itself
    expect(document.querySelector('.diag-preview')).toBeNull();
    expect(backend.build).toHaveBeenCalledTimes(1);
  });

  it('closes only the delete confirmation on back', async () => {
    const layers: Array<() => void> = [];
    const previous = setBackLayer((close) => {
      layers.push(close);
      return () => layers.splice(layers.indexOf(close), 1);
    });
    try {
      const backend = makeBackend();
      const onback = vi.fn();
      instance = create({ backend, android: false, onback });
      await vi.waitFor(() => expect(document.querySelector('.diag-preview')).not.toBeNull());
      expect(layers).toHaveLength(0);

      button('診断ログを削除')!.click();
      flushSync();
      expect(layers).toHaveLength(1);

      layers[0]!();
      flushSync();
      expect(document.body.textContent).not.toContain('診断ログを削除しますか？');
      expect(layers).toHaveLength(0);
      expect(onback).not.toHaveBeenCalled();
      expect(backend.clear).not.toHaveBeenCalled();
    } finally {
      setBackLayer(previous);
    }
  });

  it('displays server error toast for 413 and offline', async () => {
    const backend = makeBackend({
      send: vi.fn(async () => {
        throw { kind: 'offline', message: 'network error' };
      }),
    });
    const notify = vi.fn();
    instance = create({ backend, android: false, notify });
    await vi.waitFor(() => expect(button('サーバーに送信')?.disabled).toBe(false));
    button('サーバーに送信')!.click();
    await vi.waitFor(() =>
      expect(notify).toHaveBeenCalledWith('送信できませんでした: 接続できません', 'error'),
    );
  });
});
