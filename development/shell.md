# shell（画面の土台の状態と部品）

最終更新: v0.30.4

`@3pino/app-kit-web/shell` と `@3pino/app-kit-web/shell/Toasts.svelte`・`@3pino/app-kit-web/shell/ConfirmDialog.svelte`。

## Shell（状態）

`new Shell<送り主の型, 拡大表示の型>()`。チャット・通話・設定・サーバーを知らない。持つもの:

- **トースト**: `toast(text, kind?, action?, ms = 5000, avatar?)` は id を返す。`ms` が null なら dismiss まで残る。`dismiss(id)`。
- **確認**: `confirm({ title, body?, okLabel, ngLabel?, danger? })` は `Promise<boolean>`。`confirmReq` に開いている要求がある（`ConfirmDialog` に渡す）。
- **拡大表示**: `openLightbox(item, gallery?)`。`lightbox` は今の 1 枚、`lightboxGallery` は前後の一覧（呼ぶたびに取り直す）。
- **戻る操作の層**: `addPluginBack(run)` は外すための関数を返す。`back(nav)` は「拡大表示 → 層（新しい順）→ `nav()`」の順に 1 つ戻す。`backDepth(navDepth)` は戻れる回数。

`nav` は呼び出し側の遷移の履歴（タブ・パネルなど）。Shell は履歴を持たないので、アプリが遷移を決める。

## TabUi（タブのあるアプリの状態）

`new TabUi<タブの型>(ホームのタブ, shell?)`。Pinohub・Offsave・Widfull の `ui` の土台。アプリは継承して、自分の状態（設定のサブ画面など）を足す。

- **タブ**: `tab`。`selectTab(tab)` はタブを替え、`tabChanged(tab)`（アプリが上書きする。設定のサブ画面を閉じるなど）を呼んでから、開いている層を新しい順に閉じる。
- **幅**: `isMobile` は `MOBILE_QUERY`（`(max-width: 767px)`）に合わせて変わり、`<html>` の `is-mobile` クラスを切り替える。`forceMobile(on)` で幅に関係なく強制でき、強制中は `mobileForced` が `true` で `<html data-dev-mobile="true">` になる。
- **戻る操作の層**: `pushLayer(close)` は外すための関数を返す（2 回呼んでもよい）。層の配列はリアクティブにしないので、`$effect` の中から呼んでも、その effect を作り直さない。`depth()` は「層の数 + ホーム以外のタブなら 1」。`back()` は新しい層を外してから `close` を呼び、層がなければホームへ戻る。どちらもなければ false。
- **トースト・確認**: `toast()`・`confirm()` は `shell` に委ねる。
- **更新の後の復元**: `updateRestart.tabs(ui)` でタブを戻す（`tabChanged` は呼ばない）。サブ画面は `updateRestart.screen()` で足す（[README](../README.md#更新のときの終了と復元)）。

```ts
class Ui extends TabUi<Tab> {
  settingsSub = $state<SettingsSub | null>(null);
  protected tabChanged(tab: Tab) {
    if (tab !== 'settings') this.settingsSub = null;
  }
}
export const ui = new Ui('home');
```

## startAppShell（App.svelte の起動処理）

App.svelte の初期化の中で 1 回呼ぶ（中で `onMount` と `$effect` を使う）。まとめて始めるもの: 画面の高さ（`startViewportSync`）・拡大の止め（`startZoomGuard`）・右クリックのメニューの止め・外部リンクを OS のブラウザで開く・開発者ツール（Ctrl+Shift+I と F12。デスクトップの Tauri のみ。アプリの Rust 側に `open_devtools` コマンドが必要で、tauri-kit が提供する）・Alt+← の戻る・Android の戻るボタン（`startBackNav`）・確認を戻る操作で取り消す（`confirmLayer` を渡したとき）・ui-kit-web の `Select` の一覧を戻る操作で閉じる（`backLayer` か `confirmLayer` を渡したとき）・ui-kit-web のツールチップ（[`installTooltips`](https://github.com/3pino/ui-kit-web/blob/main/development/ui.md#ツールチップ)）。

```ts
startAppShell({
  nav: ui,
  depthKey: 'offsaveDepth',
  confirmLayer: { request: () => ui.shell.confirmReq, pushLayer: (close) => ui.pushLayer(close) },
});
```

アプリごとの違いはオプションで残す:

| オプション | 既定 | 違い |
| --- | --- | --- |
| `nav`・`depthKey` | 必須 | 戻る先（`depth()`・`back()`）と、WebView の履歴の state のキー |
| `confirmLayer` | 無し | 渡すと、開いている確認を戻る操作で取り消す |
| `backLayer` | `confirmLayer.pushLayer` | `(close) => remove`。開いている `Select` の一覧を、戻る操作で閉じる（ui-kit-web の `setBackLayer` に登録する。アプリは `setBackLayer` を呼ばない）。`TabUi` で `confirmLayer` を渡すアプリは指定不要。他は自分の関数を渡す（Disnans は `(close) => ui.addPluginBack(close)`、Fixplor は `(close) => host.shell.addPluginBack(close)`） |
| `isMobile` | 無し | `backNav: 'mobile'` で使う |
| `backNav` | `'android'` | `'mobile'` はモバイルの幅のときも（`isMobile()` を effect の中で読む。Android では常に有効。Disnans）、`'always'` はどこでも |
| `backKey` | `'handled'` | Alt+← で戻れたときのみ既定の動作を止める。`'always'` は常に止める（Disnans）。`'none'` はこのキーをアプリに任せる（キーを設定で変えられる Fixplor） |
| `devtools` | `true` | false で Ctrl+Shift+I も F12 も使わない（アプリのキー設定で開く Fixplor） |
| `devtoolsF12` | `true` | false で Ctrl+Shift+I のみ（F12 を別に使うアプリ） |
| `update` | 無し | 非推奨。渡しても無視する（`startAppShell` は更新の確認・通知を行わない。更新は Pinohub がまとめて管理し、各アプリは設定画面の `UpdateSettings` から手動で確認・実行できる） |
| `openExternal` | 何も言わずに `plugin-opener` で開く | 失敗を知らせたいアプリは自分の関数を渡す（Pinohub） |

## Toasts.svelte

```svelte
<Toasts toasts={shell.toasts} dismiss={(id) => shell.dismiss(id)}>
  {#snippet avatar(a)}<MyAvatar value={a} />{/snippet}
</Toasts>
```

- 通知の見た目（上端の中央・error の帯・操作ボタン・閉じるボタン）は土台。色と間隔は design-system のトークン。
- 送り主の表示は、`avatar` の snippet で渡す（無い通知は枠も出さない）。
- 操作（action）は、実行してから閉じる。

## ConfirmDialog.svelte

```svelte
<ConfirmDialog request={shell.confirmReq} />
```

- 「キャンセル」は `ngLabel`（省くと既定の文字）。`danger` で OK ボタンを危険の色にする。
- 閉じる・キャンセルは false、OK は true で resolve する。

## アプリの接続（例: Disnans）

- アプリの `ui` は `Shell` を 1 つ持ち、トーストや確認の呼び出しを委ねる（呼び出し側の書き方を変えないため）。
- Disnans の `Toasts.svelte` は、`ui.toasts` と送り主のアイコン（チャットの AuthorAvatar）を渡す薄いラッパー。
- 拡大表示の部品は、viewer-kit-web の `viewers/LightboxView.svelte` を使う。
- 遷移の履歴と設定の画面の枠は、アプリ側が持つ。
