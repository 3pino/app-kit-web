import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  closed: [] as number[],
  channels: [] as { onmessage: ((p: unknown) => void) | null }[],
}));
vi.mock('@tauri-apps/api/core', () => ({
  invoke: (...a: unknown[]) => mocks.invoke(...a),
  Channel: class {
    onmessage: ((p: unknown) => void) | null = null;
    constructor() {
      mocks.channels.push(this);
    }
  },
  Resource: class {
    constructor(private readonly rid: number) {}
    async close() {
      mocks.closed.push(this.rid);
    }
  },
}));

import { tauriRestartPlugin } from './restartPlugin';

beforeEach(() => {
  mocks.invoke.mockReset();
  mocks.closed.length = 0;
  mocks.channels.length = 0;
});

describe('tauriRestartPlugin', () => {
  it('reads the status, and null for an app without the plugin', async () => {
    mocks.invoke.mockResolvedValueOnce({ work: [], mark: 'a:0' });
    expect(await tauriRestartPlugin.status()).toEqual({ work: [], mark: 'a:0' });
    expect(mocks.invoke).toHaveBeenLastCalledWith('plugin:update-restart|status');
    mocks.invoke.mockRejectedValueOnce('plugin update-restart not found');
    expect(await tauriRestartPlugin.status()).toBeNull();
    mocks.invoke.mockResolvedValueOnce(undefined);
    expect(await tauriRestartPlugin.status()).toBeNull();
  });

  it('calls the commands with their arguments', async () => {
    await tauriRestartPlugin.prepare('a:1');
    await tauriRestartPlugin.abort();
    await tauriRestartPlugin.restart('a:2');
    await tauriRestartPlugin.installDeb(7, 'a:3');
    await tauriRestartPlugin.close(7);
    expect(mocks.invoke.mock.calls).toEqual([
      ['plugin:update-restart|prepare', { confirmed: 'a:1' }],
      ['plugin:update-restart|abort'],
      ['plugin:update-restart|restart', { confirmed: 'a:2' }],
      ['plugin:update-restart|install_deb', { rid: 7, confirmed: 'a:3' }],
    ]);
    expect(mocks.closed).toEqual([7]);
  });

  it('downloads the deb with a channel for the progress', async () => {
    const seen: unknown[] = [];
    mocks.invoke.mockImplementation(async () => {
      mocks.channels[0].onmessage?.({ event: 'Progress', data: { chunkLength: 4 } });
      return 9;
    });
    expect(await tauriRestartPlugin.downloadDeb(3, (ev) => seen.push(ev))).toBe(9);
    expect(mocks.invoke).toHaveBeenCalledWith('plugin:update-restart|download_deb', { rid: 3, onEvent: mocks.channels[0] });
    expect(seen).toEqual([{ event: 'Progress', data: { chunkLength: 4 } }]);
  });
});
