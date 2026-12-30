// テーマ（3pino/tauri-kit の `tauri-plugin-theme`）の画面側: 適用する CSS と、設定の 2 つの選択。
// テーマは CSS ファイル 1 つ（works の docs/themes.md）。選択は「全アプリ」と「このアプリ」で、反映はプラグインのイベントで届く。
// Android（editable でない所）はイベントが無いので、画面に戻ったときに読み直す。

import { invokeNative } from '../core/nativeInvoke';
import { getItem, setItem } from '../core/storage';

export type ThemeScope = 'all' | 'own';

/** プラグインの返り値。"" は標準 */
export interface ThemeState {
  /** テーマを選択できるか（Android は、テーマに対応した Pinohub がある場合） */
  available: boolean;
  /** テーマのファイルを作成して開けるか（PC） */
  editable: boolean;
  /** 全アプリのテーマ */
  all: string;
  /** このアプリのテーマ。null は「全アプリと同じ」 */
  own: string | null;
  themes: string[];
  /** このアプリに適用するテーマ（ファイルが無い間は標準） */
  applied: string;
  css: string;
  error: string | null;
}

/** 他の場所で持っていたテーマ（Disnans のサーバーのテーマ）の取り込み */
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
  private sheet: CSSStyleSheet | null = null;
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
    this.apply(getItem(this.cacheKey) ?? '');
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

  /** theme は "" で標準、null は「全アプリと同じ」（scope が own のとき） */
  async select(scope: ThemeScope, theme: string | null): Promise<void> {
    await this.run('select', { scope, theme });
  }

  /** ひな型から作成して、開く */
  async create(): Promise<void> {
    if (await this.run('create')) await this.openFile();
  }

  /** このアプリに適用中のテーマのファイルを開く */
  async openFile(): Promise<void> {
    await this.open('open_file', 'ファイルを開けません');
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

  private async open(command: string, failed: string): Promise<void> {
    this.error = null;
    try {
      await invokeNative(PLUGIN, command);
    } catch (e) {
      console.warn(`[theme] ${command} failed`, e);
      this.error = failed;
    }
  }

  private take(state: ThemeState): void {
    this.state = state;
    this.apply(state.css);
    setItem(this.cacheKey, state.css && state.css.length <= MAX_CACHE_CHARS ? state.css : null);
  }

  // adoptedStyleSheets は、本体・後から読み込んだ部品・プラグインの CSS のどれよりも後になる
  private apply(css: string): void {
    if (!css && !this.sheet) return;
    this.sheet ??= new CSSStyleSheet();
    this.sheet.replaceSync(css);
    if (!document.adoptedStyleSheets.includes(this.sheet)) {
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, this.sheet];
    }
  }
}
