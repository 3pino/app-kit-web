// The screen state of an app with tabs: the shared Shell (toasts, confirmations), the current tab,
// whether the screen is narrow (mobile), and the layers the back action closes (sub-pages, dialogs).
// Apps extend it with their own state (for example the settings sub-page) and override `tabChanged`.
import { Shell } from './shell.svelte';

/** The width breakpoint (@3pino/design-system: 767px and below is mobile). */
export const MOBILE_QUERY = '(max-width: 767px)';

export class TabUi<T extends string> {
  readonly shell: Shell;
  /** The tab back goes to when nothing else is open; back from it sends the app to the background. */
  readonly home: T;
  tab = $state<T>() as T;
  private narrow = typeof matchMedia === 'function' ? matchMedia(MOBILE_QUERY).matches : false;
  mobileForced = $state(false);
  isMobile = $state(false);
  // Not reactive: pushing a layer from inside an $effect must not re-run that effect (it would read and write it).
  private layers: { close: () => void }[] = [];
  /** Bumped when layers change, so depth() readers (Android back history) update. pushLayer only writes it. */
  private layersChanged = $state(0);
  private changes = 0;

  constructor(home: T, shell: Shell = new Shell()) {
    this.home = home;
    this.tab = home;
    this.shell = shell;
    this.applyMobile();
    if (typeof matchMedia === 'function') {
      matchMedia(MOBILE_QUERY).addEventListener('change', (e) => {
        this.narrow = e.matches;
        this.applyMobile();
      });
    }
  }

  /** Forces the mobile layout regardless of width; `false` returns to width-based mode. */
  forceMobile(on: boolean): void {
    this.mobileForced = on;
    this.applyMobile();
  }

  private applyMobile(): void {
    this.isMobile = this.mobileForced || this.narrow;
    if (typeof document === 'undefined') return;
    const el = document.documentElement;
    el.classList.toggle('is-mobile', this.isMobile);
    if (this.mobileForced) el.dataset.devMobile = 'true';
    else delete el.dataset.devMobile;
  }

  toast(text: string, kind: 'info' | 'error' = 'info', action?: { label: string; run: () => void }, ms: number | null = 5000): number {
    return this.shell.toast(text, kind, action, ms);
  }

  confirm = (opts: Parameters<Shell['confirm']>[0]): Promise<boolean> => this.shell.confirm(opts);

  /** Called by selectTab after the tab changes and before the open layers close (reset the app's own sub-pages here). */
  protected tabChanged(_tab: T): void {}

  /** Shows the tab and closes the sub-pages and dialogs that were open. */
  selectTab(tab: T): void {
    this.tab = tab;
    this.tabChanged(tab);
    for (const l of [...this.layers].reverse()) l.close();
  }

  /**
   * While a sub-page or dialog is open, the back action (Android back, Alt+Left) calls `close`.
   * Returns the remover; the screen calls it when it closes (calling it twice is safe).
   */
  pushLayer(close: () => void): () => void {
    const entry = { close };
    this.layers = [...this.layers, entry];
    this.layersChanged = ++this.changes;
    return () => {
      this.layers = this.layers.filter((l) => l !== entry);
      this.layersChanged = ++this.changes;
    };
  }

  /** How many times back can go: open layers, plus one to go home from another tab. */
  depth(): number {
    void this.layersChanged;
    return this.layers.length + (this.tab === this.home ? 0 : 1);
  }

  /**
   * Goes back one step: closes the newest layer, or else goes home from another tab.
   * False when there is nothing to close (Android then sends the app to the background).
   */
  back(): boolean {
    const top = this.layers.at(-1);
    if (top) {
      // Remove the layer first: waiting for the screen's cleanup would let one back action close the same layer twice.
      this.layers = this.layers.slice(0, -1);
      this.layersChanged = ++this.changes;
      top.close();
      return true;
    }
    if (this.tab !== this.home) {
      this.selectTab(this.home);
      return true;
    }
    return false;
  }
}
