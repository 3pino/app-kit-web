// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, tick, unmount } from 'svelte';
import SettingChecks from './SettingChecks.svelte';
import { fixErrorText, type ChecksResult, type SettingsBackend } from './index';

// 確認の一覧と「直す」。仕組み（backend）は偽物で、確認と「直す」の答えを決める。

let instance: ReturnType<typeof mount> | undefined;
afterEach(async () => {
  if (instance) await unmount(instance);
  instance = undefined;
  document.body.innerHTML = '';
});

const items = [
  { id: 'battery', name: '電池の最適化の対象外' },
  { id: 'notifications', name: '通知' },
];

function result(state: ChecksResult['state'], oks: Record<string, boolean>, error: string | null = null): ChecksResult {
  return {
    state,
    manager: state === 'not_installed' ? null : 'moe.shizuku.privileged.api',
    items: Object.entries(oks).map(([id, ok]) => ({ id, ok, error: ok ? null : error })),
  };
}

async function setup(backend: SettingsBackend, notify = vi.fn(), onchange = vi.fn()) {
  instance = mount(SettingChecks, { target: document.body, props: { items, backend, notify, onchange } });
  await vi.waitFor(() => expect(onchange).toHaveBeenCalled());
  flushSync();
  return { notify, onchange };
}
const text = (): string => document.body.textContent ?? '';
const button = (label: string): HTMLButtonElement | undefined =>
  [...document.querySelectorAll<HTMLButtonElement>('button')].find((b) => (b.textContent ?? '').includes(label));

describe('SettingChecks（設定の確認と「直す」）', () => {
  it('開くと確認して、すべて付いていれば「直す」を出さない', async () => {
    const backend: SettingsBackend = {
      check: vi.fn(async () => result('ready', { battery: true, notifications: true })),
      fix: vi.fn(),
      openShizuku: vi.fn(),
    };
    await setup(backend);
    expect(backend.check).toHaveBeenCalledWith(['battery', 'notifications']);
    expect(text()).toContain('電池の最適化の対象外');
    expect(button('直す')).toBeUndefined();
  });

  it('足りなければ 1 つの「直す」。押すと直して、結果を知らせる', async () => {
    const fix = vi.fn(async () => result('ready', { battery: true, notifications: true }));
    const backend: SettingsBackend = {
      check: vi.fn(async () => result('no_permission', { battery: false, notifications: true })),
      fix,
      openShizuku: vi.fn(),
    };
    const { notify } = await setup(backend);
    expect(document.querySelectorAll('button')).toHaveLength(1);
    button('直す')!.click();
    await vi.waitFor(() => expect(notify).toHaveBeenCalledWith('直しました'));
    expect(fix).toHaveBeenCalledWith(['battery', 'notifications']);
    await tick();
    expect(button('直す')).toBeUndefined();
  });

  it('shows explanation and open button when Shizuku is not running', async () => {
    const openShizuku = vi.fn(async () => true);
    const backend: SettingsBackend = {
      check: vi.fn(async () => result('not_running', { battery: false, notifications: true })),
      fix: vi.fn(async () => result('not_running', { battery: false, notifications: true }, 'shizuku_not_running')),
      openShizuku,
    };
    const { notify } = await setup(backend);
    expect(text()).toContain('Shizuku が動作していません');
    button('Shizuku を開く')!.click();
    expect(openShizuku).toHaveBeenCalled();
    button('直す')!.click();
    await vi.waitFor(() => expect(notify).toHaveBeenCalledWith(expect.stringContaining('Shizuku が動作していません'), 'error'));
  });

  it('hides open button when Shizuku is not installed', async () => {
    const backend: SettingsBackend = {
      check: vi.fn(async () => result('not_installed', { battery: false, notifications: false })),
      fix: vi.fn(),
      openShizuku: vi.fn(),
    };
    await setup(backend);
    expect(text()).toContain('Shizuku がインストールされていません');
    expect(button('Shizuku を開く')).toBeUndefined();
  });

  it('直せなかった項目は、理由を説明に出す', async () => {
    const backend: SettingsBackend = {
      check: vi.fn(async () => result('ready', { battery: true, notifications: false }, 'unsupported')),
      fix: vi.fn(),
      openShizuku: vi.fn(),
    };
    await setup(backend);
    expect(text()).toContain('この Android では、自動では直せません');
  });
});

describe('fixErrorText', () => {
  it('理由を文にする', () => {
    expect(fixErrorText(null)).toBeNull();
    expect(fixErrorText('shizuku_denied')).toContain('許可されていません');
    expect(fixErrorText('failed: Security exception')).toBe('直せませんでした');
    expect(fixErrorText('unknown')).toBe('この項目は確認できません');
  });
});
