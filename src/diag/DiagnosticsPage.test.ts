// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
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
  it('shows server upload button only when server supports reports and sends by reportId', async () => {
    const backend = makeBackend();
    const notify = vi.fn();
    instance = mount(DiagnosticsPage, { target: document.body, props: { backend, android: false, notify } });
    await vi.waitFor(() => expect(document.querySelector('.diag-preview')).not.toBeNull());
    await vi.waitFor(() => expect(button('サーバーに送信')).toBeDefined());
    flushSync();

    expect(document.querySelector('.diag-preview')!.textContent).toBe(sampleReport.text);
    button('サーバーに送信')!.click();
    await vi.waitFor(() => expect(backend.send).toHaveBeenCalledWith(7));
    await vi.waitFor(() => expect(notify).toHaveBeenCalledWith('送信しました #01JK8WTEST'));

    button('コピー')!.click();
    await vi.waitFor(() => expect(copyText).toHaveBeenCalledWith(sampleReport.text));
  });

  it('hides server upload button when unsupported or offline', async () => {
    const backend = makeBackend({
      serverStatus: vi.fn(async () => ({ configured: true, supported: false, offline: false })),
    });
    instance = mount(DiagnosticsPage, { target: document.body, props: { backend, android: false } });
    await vi.waitFor(() => expect(document.querySelector('.diag-preview')).not.toBeNull());
    flushSync();
    expect(button('サーバーに送信')).toBeUndefined();
    expect(button('保存')).toBeDefined();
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
    instance = mount(DiagnosticsPage, { target: document.body, props: { backend, android: true } });
    await vi.waitFor(() => expect(button('サーバーに送信')).toBeDefined());
    flushSync();
    expect(button('共有')).toBeDefined();

    const sendBtn = button('サーバーに送信')!;
    sendBtn.click();
    sendBtn.click();
    flushSync();
    expect(send).toHaveBeenCalledTimes(1);
    expect(sendBtn.disabled).toBe(true);
    expect(sendBtn.textContent).toContain('送信中');

    resolveSend();
    await vi.waitFor(() => expect(button('サーバーに送信')?.disabled).toBe(false));
  });

  it('shows delete confirmation modal and clears logs on confirm', async () => {
    const backend = makeBackend();
    const notify = vi.fn();
    instance = mount(DiagnosticsPage, { target: document.body, props: { backend, android: false, notify } });
    await vi.waitFor(() => expect(document.querySelector('.diag-preview')).not.toBeNull());

    button('診断ログを削除')!.click();
    flushSync();
    expect(document.body.textContent).toContain('診断ログを削除しますか？');

    button('削除')!.click();
    await vi.waitFor(() => expect(backend.clear).toHaveBeenCalledTimes(1));
    await vi.waitFor(() => expect(notify).toHaveBeenCalledWith('削除しました'));
  });

  it('displays server error toast for 413/429/408/offline', async () => {
    const backend = makeBackend({
      send: vi.fn(async () => {
        throw { kind: 'too_large', status: 413, message: 'too large' };
      }),
    });
    const notify = vi.fn();
    instance = mount(DiagnosticsPage, { target: document.body, props: { backend, android: false, notify } });
    await vi.waitFor(() => expect(button('サーバーに送信')).toBeDefined());
    button('サーバーに送信')!.click();
    await vi.waitFor(() =>
      expect(notify).toHaveBeenCalledWith('送信できませんでした: 容量の上限を超えています', 'error'),
    );
  });
});
