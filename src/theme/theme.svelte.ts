// テーマ（3pino/tauri-kit の `tauri-plugin-theme`）の画面側: 適用する CSS と、選択と順番の変更。
// テーマは CSS ファイル 1 つ（works の docs/themes.md）。複数を選択でき、一覧の順に適用する（後のものが優先）。
// 変更はプラグインのイベントで届く。Android（editable でない所）はイベントが無いので、画面に戻ったときに読み直す。

import { invokeNative } from '../core/nativeInvoke';
import { getItem, setItem } from '../core/storage';

export type ThemeScope = 'all' | 'own';

/** プラグインの返り値 */
export interface ThemeState {
  /** テーマを選択できるか（Android は、テーマに対応した Pinohub がある場合） */
  available: boolean;
  /** テーマのファイルを作成して開けるか（PC） */
  editable: boolean;
  /** 一覧: テーマと、選択中でファイルの無い名前。適用する順 */
  themes: string[];
  /** themes のうち、ファイルの無いもの */
  missing: string[];
  /** 全アプリで使うテーマ */
  all: string[];
  /** このアプリで使うテーマ。null は「全アプリと同じ」 */
  own: string[] | null;
  /** このアプリに適用するテーマ */
  applied: string[];
  /** applied の CSS（同じ順） */
  css: string[];
  error: string | null;
}

/** 選択と順番の変更 */
export type ThemeChange =
  | { kind: 'set'; scope: ThemeScope; theme: string; on: boolean }
  | { kind: 'same'; same: boolean }
  | { kind: 'order'; order: string[] };

/** 他の場所で持っていたテーマ（Disnans のサーバーのテーマ）の取り込み。各 PC で Disnans 0.2.107 以降を一度開いた後は、消せる */
export interface ThemeImport {
  id: string;
  name: string;
  css: string;
}

const PLUGIN = 'theme';
const CHANGED_EVENT = 'theme://changed';
/** 起動の直後に使う CSS を覚える上限（localStorage を圧迫しないように） */
const MAX_CACHE_CHARS = 256 * 1024;

const UNSAVED = 'テーマを保存できません';

export class ThemeStore {
  /** 読み込むまでと、プラグインの無い所では null */
  state = $state<ThemeState | null>(null);
  /** 直前の操作の失敗 */
  error = $state<string | null>(null);

  private readonly cacheKey: string;
  /** テーマごとに 1 つ（1 つが壊れていても、他は適用する） */
  private sheets: CSSStyleSheet[] = [];
  private started: Promise<void> | null = null;
  /** イベントや操作で新しい状態になった回数（それより古い返り値を捨てる） */
  private changes = 0;

  /** app はアプリの ID（works の apps.json） */
  constructor(readonly app: string) {
    this.cacheKey = `${app}.themeCache`;
  }

  /** 起動のときに、最初の画面より前に呼ぶ（待たなくてよい）。前回の CSS をすぐに適用する */
  start(): Promise<void> {
    return (this.started ??= this.load());
  }

  private async load(): Promise<void> {
    document.documentElement.dataset.app = this.app;
    this.apply(cachedSheets(getItem(this.cacheKey)));
    try {
      const { listen } = await import('@tauri-apps/api/event');
      await listen<ThemeState>(CHANGED_EVENT, (event) => {
        this.changes++;
        this.take(event.payload);
      });
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState !== 'visible' || !this.state || this.state.editable) return;
        void this.read().catch((e) => console.warn('[theme] could not reload', e));
      });
      await this.read();
    } catch (e) {
      // Tauri の外か、プラグインの無いアプリ
      console.warn('[theme] could not load', e);
    }
  }

  private async read(): Promise<void> {
    const before = this.changes;
    const state = await invokeNative<ThemeState>(PLUGIN, 'get');
    if (before === this.changes) this.take(state);
  }

  /** 失敗したら false（error にメッセージ） */
  async change(change: ThemeChange): Promise<boolean> {
    return this.run('change', { change });
  }

  /** ひな型から作成して、開く */
  async create(scope: ThemeScope): Promise<void> {
    if (!(await this.run('create', { scope }))) return;
    // 新しいテーマは、一覧の最後
    const themes = this.state?.themes ?? [];
    if (themes.length > 0) await this.openFile(themes[themes.length - 1]);
  }

  async openFile(theme: string): Promise<void> {
    await this.open('open_file', 'ファイルを開けません', { theme });
  }

  async openFolder(): Promise<void> {
    await this.open('open_folder', 'フォルダを開けません');
  }

  /** 一度のみ取り込む。selected は、このアプリで使っていたテーマの ID */
  async importThemes(themes: ThemeImport[], selected: string | null): Promise<boolean> {
    return this.run('import', { themes, selected });
  }

  private async run(command: string, args?: Record<string, unknown>): Promise<boolean> {
    this.error = null;
    try {
      const state = await invokeNative<ThemeState>(PLUGIN, command, args);
      this.changes++;
      this.take(state);
      return true;
    } catch (e) {
      this.error = typeof e === 'string' ? e : UNSAVED;
      return false;
    }
  }

  private async open(command: string, failed: string, args?: Record<string, unknown>): Promise<void> {
    this.error = null;
    try {
      await invokeNative(PLUGIN, command, args);
    } catch (e) {
      console.warn(`[theme] ${command} failed`, e);
      this.error = failed;
    }
  }

  private take(state: ThemeState): void {
    this.state = state;
    this.apply(state.css);
    const cache = JSON.stringify(state.css);
    setItem(this.cacheKey, state.css.length > 0 && cache.length <= MAX_CACHE_CHARS ? cache : null);
  }

  // adoptedStyleSheets は、<style>・<link> のどの CSS よりも後になる（後から読み込んだものにも勝つ）
  private apply(css: string[]): void {
    if (css.length === 0 && this.sheets.length === 0) return;
    const others = document.adoptedStyleSheets.filter((s) => !this.sheets.includes(s));
    this.sheets.length = Math.min(this.sheets.length, css.length);
    css.forEach((text, i) => (this.sheets[i] ??= new CSSStyleSheet()).replaceSync(text));
    document.adoptedStyleSheets = [...others, ...this.sheets];
  }
}

/** 覚えておいた CSS。v0.29 までは、1 つの CSS をそのまま保存していた */
function cachedSheets(cache: string | null): string[] {
  if (!cache) return [];
  try {
    const sheets: unknown = JSON.parse(cache);
    if (Array.isArray(sheets) && sheets.every((s) => typeof s === 'string')) return sheets;
  } catch {
    // 1 つの CSS
  }
  return [cache];
}
