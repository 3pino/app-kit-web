// What every app's App.svelte starts the same way: viewport and zoom, the context menu, the update watch,
// external links, the developer tools key, back (Alt+Left and Android's back button), and cancelling a confirmation with back.
// Call it while App.svelte initializes (it uses onMount and $effect). Where the apps differ, an option keeps each one's behavior.
import { onMount, untrack } from 'svelte';
import { isBackKey, startBackNav } from '../core/backNav';
import { startContextMenuGuard } from '../core/contextMenu';
import { externalLinkHref } from '../core/externalLink';
import { isAndroid, isTauri } from '../core/platform';
import { startViewportSync, startZoomGuard } from '../core/viewport';
import { startUpdateWatch, type UpdateWatchDeps } from '../updater/updateWatch';
import type { ShellConfirm } from './shell.svelte';

export type AppShellOptions = {
  /** Back: how many steps back can go, and one step back (false when there is nothing to go back to). */
  nav: { depth(): number; back(): boolean };
  /** The history state key for Android's back button ('offsaveDepth'). */
  depthKey: string;
  /**
   * When back follows the WebView history (Android's back button):
   * 'android' (default) only on Android, 'mobile' also while `isMobile()` is true, 'always' everywhere.
   */
  backNav?: 'android' | 'mobile' | 'always';
  /** Read inside an effect for backNav 'mobile' (follows the width). */
  isMobile?: () => boolean;
  /**
   * Alt+Left on a PC goes back. 'handled' (default) stops the browser's own handling only when back went somewhere;
   * 'always' always stops it; 'none' leaves the key to the app (an app with its own key map).
   */
  backKey?: 'handled' | 'always' | 'none';
  /** Ctrl+Shift+I opens the developer tools (default true; desktop Tauri only). false: the app has its own key for it. */
  devtools?: boolean;
  /** F12 opens the developer tools as well as Ctrl+Shift+I (default true; ignored when `devtools` is false). */
  devtoolsF12?: boolean;
  /** Opens an external link (default: the OS browser through @tauri-apps/plugin-opener, silently). */
  openExternal?: (href: string) => unknown;
  /**
   * The update watch (startUpdateWatch); null or left out: none.
   * A function is read inside an effect: the watch starts when it returns the deps (not null) and stops when it returns null
   * (an app that decides after it has started, e.g. not in a small window).
   */
  update?: UpdateWatchDeps | null | (() => UpdateWatchDeps | null);
  /**
   * While a confirmation is open, back cancels it: the current request and the layer stack to put it on.
   * Left out: back does not touch confirmations.
   */
  confirmLayer?: { request: () => ShellConfirm | null; pushLayer: (close: () => void) => () => void };
};

async function openWithOpener(href: string): Promise<void> {
  const m = await import('@tauri-apps/plugin-opener');
  await m.openUrl(href);
}

/** True when the key opens the developer tools: Ctrl+Shift+I, and F12 when `f12`. */
export function isDevtoolsKey(e: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'shiftKey'>, f12: boolean): boolean {
  const ctrlShiftI = e.ctrlKey && e.shiftKey && (e.key === 'I' || e.key === 'i');
  return ctrlShiftI || (f12 && e.key === 'F12');
}

/** Whether back follows the WebView history now (read inside an effect, so 'mobile' follows the width). */
export function backNavActive(mode: AppShellOptions['backNav'], isMobile: boolean, android: boolean): boolean {
  if (mode === 'always') return true;
  if (mode === 'mobile') return isMobile || android;
  return android;
}

export function startAppShell(opts: AppShellOptions): void {
  const backKey = opts.backKey ?? 'handled';
  const f12 = opts.devtoolsF12 ?? true;
  const devtools = opts.devtools ?? true;
  const openExternal = opts.openExternal ?? ((href: string) => void openWithOpener(href).catch(() => {}));

  onMount(() => {
    // Keep the app as tall as the visible area (keyboard included); block pinch and Ctrl+wheel zoom.
    const stopViewport = startViewportSync();
    const stopZoom = startZoomGuard();
    // No WebView context menu (reload, save, print, ...); inputs keep theirs.
    const stopMenu = startContextMenuGuard();

    // External links open in the default browser.
    const onClick = (e: MouseEvent) => {
      const href = externalLinkHref(e, location.origin);
      if (!href) return;
      e.preventDefault();
      void openExternal(href);
    };
    document.addEventListener('click', onClick);

    const onKey = (e: KeyboardEvent) => {
      // Developer tools, release builds included (desktop only).
      if (devtools && isTauri() && !isAndroid() && isDevtoolsKey(e, f12)) {
        e.preventDefault();
        void import('@tauri-apps/api/core').then(({ invoke }) => invoke('open_devtools'));
        return;
      }
      // Alt+Left on a PC: same as Android's back.
      if (backKey === 'none' || isAndroid() || !isBackKey(e)) return;
      if (backKey === 'always') {
        e.preventDefault();
        opts.nav.back();
      } else if (opts.nav.back()) {
        e.preventDefault();
      }
    };
    window.addEventListener('keydown', onKey);

    return () => {
      stopViewport();
      stopZoom();
      stopMenu();
      document.removeEventListener('click', onClick);
      window.removeEventListener('keydown', onKey);
    };
  });

  // Check for a new version in the background and tell the user.
  const update = opts.update;
  if (update) {
    $effect(() => {
      const deps = typeof update === 'function' ? update() : update;
      if (!deps) return;
      // The first check reads the updater's state: keep it out of this effect's dependencies.
      return untrack(() => startUpdateWatch(deps));
    });
  }

  // An open confirmation is cancelled by back.
  const confirmLayer = opts.confirmLayer;
  if (confirmLayer) {
    $effect(() => {
      const req = confirmLayer.request();
      if (!req) return;
      return confirmLayer.pushLayer(() => req.resolve(false));
    });
  }

  // Back follows the WebView history: Android's back button closes layers one by one, then the app goes to the background.
  $effect(() => {
    if (!backNavActive(opts.backNav, opts.isMobile?.() ?? false, isAndroid())) return;
    const nav = startBackNav(opts.nav, history, window, { depthKey: opts.depthKey });
    $effect(() => {
      void opts.nav.depth();
      untrack(() => nav.sync());
    });
    return () => nav.stop();
  });
}
