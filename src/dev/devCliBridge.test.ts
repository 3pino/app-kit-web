// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEV_CLI_DOM_EVENT,
  DEV_CLI_MOBILE_EVENT,
  startDevCliBridge,
  type DevCliMobileController,
} from './devCliBridge';

const env = vi.hoisted(() => ({ listen: vi.fn(), invoke: vi.fn(), desktop: true }));
vi.mock('@tauri-apps/api/event', () => ({ listen: env.listen }));
vi.mock('@tauri-apps/api/core', () => ({ invoke: env.invoke }));
vi.mock('../core/platform', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../core/platform')>()),
  isDesktopWindowsOrLinuxTauri: () => env.desktop,
}));

const ids = { requestId: 'request', nonce: 'nonce' };
const payload = { ...ids, selector: 'p', mode: { kind: 'text' }, limit: 1, maxBytes: 100, all: false };

function fakeMobile(): DevCliMobileController {
  let forced = false;
  return {
    get isMobile() {
      return forced;
    },
    get mobileForced() {
      return forced;
    },
    forceMobile(on: boolean) {
      forced = on;
    },
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  env.desktop = true;
  env.listen.mockResolvedValue(() => {});
  document.body.innerHTML = '<p>example</p>';
});

async function receive(claimed: boolean, selector = payload.selector) {
  env.invoke.mockImplementation(async (command) => {
    if (command === 'plugin:dev|claim_request') return claimed;
    return undefined;
  });
  const stop = await startDevCliBridge();
  const handler = env.listen.mock.calls.find(([event]) => event === DEV_CLI_DOM_EVENT)?.[1];
  await handler({ payload: { ...payload, selector } });
  stop();
}

describe('developer CLI renderer admission', () => {
  it('forces the mobile layout and reports it when a controller is provided', async () => {
    env.invoke.mockImplementation(async (command) => command === 'plugin:dev|claim_request' || undefined);
    const stop = await startDevCliBridge({ mobile: fakeMobile() });
    const handler = env.listen.mock.calls.find(([event]) => event === DEV_CLI_MOBILE_EVENT)?.[1];
    for (const [action, forced] of [['on', true], ['status', true], ['off', false]] as const) {
      await handler({ payload: { ...ids, action } });
      expect(env.invoke).toHaveBeenLastCalledWith('plugin:dev|submit_result', {
        ...ids, payload: { forced, is_mobile: forced },
      });
    }
    stop();
  });

  it('reports unsupported when no mobile controller is provided', async () => {
    env.invoke.mockImplementation(async (command) => command === 'plugin:dev|claim_request' || undefined);
    const stop = await startDevCliBridge();
    const handler = env.listen.mock.calls.find(([event]) => event === DEV_CLI_MOBILE_EVENT)?.[1];
    await handler({ payload: { ...ids, action: 'on' } });
    expect(env.invoke).toHaveBeenLastCalledWith('plugin:dev|submit_result', {
      ...ids, payload: { ok: false, code: 'unsupported' },
    });
    stop();
  });

  it('does not touch the DOM or return a result when a queued request is no longer admitted', async () => {
    const query = vi.spyOn(document, 'querySelectorAll');
    try {
      await receive(false);
      expect(query).not.toHaveBeenCalled();
      expect(env.invoke).toHaveBeenCalledWith('plugin:dev|claim_request', ids);
      expect(env.invoke.mock.calls.map(([cmd]) => cmd)).not.toContain('plugin:dev|submit_result');
    } finally {
      query.mockRestore();
    }
  });

  it('returns a fixed error without copying the invalid selector when admitted', async () => {
    await receive(true, '.dummy-secret, [');
    expect(env.invoke).toHaveBeenLastCalledWith('plugin:dev|submit_result', {
      ...ids, payload: { ok: false, code: 'invalid_selector' },
    });
  });

  it('does nothing outside desktop Windows or Linux Tauri', async () => {
    env.desktop = false;
    const stop = await startDevCliBridge({ mobile: fakeMobile() });
    expect(env.listen).not.toHaveBeenCalled();
    stop();
  });
});
