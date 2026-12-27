// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { startPermissionWatch } from './permissionWatch';
import type { ChecksResult, NamedSetting } from './index';

const items: NamedSetting[] = [
  { id: 'all_files', name: 'すべてのファイルへのアクセス' },
  { id: 'battery', name: '電池の最適化から除外' },
];

const result = (oks: Record<string, boolean>): ChecksResult => ({
  state: 'ready',
  manager: null,
  items: Object.entries(oks).map(([id, ok]) => ({ id, ok, error: null })),
});

describe('startPermissionWatch', () => {
  it('開いたときと戻ったときに確認して、不足を渡す', async () => {
    const watch = vi.fn(async () => result({ all_files: false, battery: true }));
    const onmissing = vi.fn();
    const w = startPermissionWatch({ items: () => items, onmissing, backend: { watch, takeOpenRequest: async () => false } });
    await vi.waitFor(() => expect(onmissing).toHaveBeenLastCalledWith([items[0]]));
    watch.mockImplementation(async () => result({ all_files: true, battery: true }));
    window.dispatchEvent(new Event('focus'));
    await vi.waitFor(() => expect(onmissing).toHaveBeenLastCalledWith([]));
    w.stop();
  });

  it('通知から開かれたら onopen', async () => {
    const onopen = vi.fn();
    const w = startPermissionWatch({
      items: () => items,
      onmissing: vi.fn(),
      onopen,
      backend: { watch: async () => result({}), takeOpenRequest: async () => true },
    });
    await vi.waitFor(() => expect(onopen).toHaveBeenCalledTimes(1));
    w.stop();
  });

  it('先の確認が後から終わっても、後の結果のまま', async () => {
    let first!: (r: ChecksResult) => void;
    const watch = vi
      .fn<() => Promise<ChecksResult>>()
      .mockImplementationOnce(() => new Promise((resolve) => (first = resolve)))
      .mockImplementation(async () => result({ all_files: true, battery: true }));
    const onmissing = vi.fn();
    const w = startPermissionWatch({ items: () => items, onmissing, backend: { watch, takeOpenRequest: async () => false } });
    await w.refresh();
    first(result({ all_files: false, battery: false }));
    await Promise.resolve();
    expect(onmissing).toHaveBeenCalledTimes(1);
    expect(onmissing).toHaveBeenLastCalledWith([]);
    w.stop();
  });
});
