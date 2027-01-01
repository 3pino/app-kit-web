/** The WebView side of the developer CLI plugin (`tauri-plugin-dev` in 3pino/tauri-kit). */
import { isDesktopWindowsOrLinuxTauri } from '../core/platform';
import { captureDom, type DomQuery } from './devDom';
import { startDevLog } from './devLog';

export const DEV_CLI_DOM_EVENT = 'dev-cli:dom-request';
export const DEV_CLI_MOBILE_EVENT = 'dev-cli:mobile-request';
const DEV_CLI_CLAIM_COMMAND = 'plugin:dev|claim_request';
const DEV_CLI_SUBMIT_COMMAND = 'plugin:dev|submit_result';

type Ids = { requestId: string; nonce: string };
type MobileQuery = { action: 'status' | 'on' | 'off' };

export type DevCliMobileController = {
  readonly isMobile: boolean;
  readonly mobileForced: boolean;
  forceMobile(on: boolean): void;
};

export type DevCliBridgeOptions = {
  /** Optional mobile layout controller (for example a `TabUi` instance). */
  mobile?: DevCliMobileController;
};

/** Answers requests until the returned function is called. */
export async function startDevCliBridge(options: DevCliBridgeOptions = {}): Promise<() => void> {
  if (!isDesktopWindowsOrLinuxTauri()) return () => {};
  // `logs` of the developer CLI needs no request of its own: `eval` reads what is kept here
  startDevLog();
  const { listen } = await import('@tauri-apps/api/event');
  const { invoke } = await import('@tauri-apps/api/core');
  const answer = <T>(event: string, run: (query: T) => unknown) =>
    listen<T & Ids>(event, async ({ payload }) => {
      const { requestId, nonce } = payload;
      if (!await invoke<boolean>(DEV_CLI_CLAIM_COMMAND, { requestId, nonce }).catch(() => false)) return;
      let result: unknown;
      try {
        result = run(payload);
      } catch {
        result = { ok: false, code: 'internal_error' };
      }
      // The app may have given up on the request before this result arrives.
      await invoke(DEV_CLI_SUBMIT_COMMAND, { requestId, nonce, payload: result }).catch(() => {});
    });
  const stopDom = await answer<DomQuery>(DEV_CLI_DOM_EVENT, (query) => captureDom(document, query));
  const stopMobile = await answer<MobileQuery>(DEV_CLI_MOBILE_EVENT, ({ action }) => {
    const mobile = options.mobile;
    if (!mobile) return { ok: false, code: 'unsupported' };
    if (action !== 'status') mobile.forceMobile(action === 'on');
    return { forced: mobile.mobileForced, is_mobile: mobile.isMobile };
  });
  return () => {
    stopDom();
    stopMobile();
  };
}
