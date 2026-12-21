# @3pino/app-kit-web

3pino のアプリの土台（Svelte 5 / TypeScript）。プラットフォームの判定・ストレージ・Tauri のプラグインの呼び出し・画面の戻る操作・トースト・確認など、どのアプリでも同じ部分を置きます。使っているアプリと、他の共通パッケージとの分担は、works の [docs/packages.md](https://github.com/3pino/works/blob/main/docs/packages.md)。

- **`@3pino/app-kit-web/core`（と `core/<名前>`）**: 画面に依らない TypeScript。DOM かブラウザの API にだけ頼る。一覧と各モジュールの役目は [docs/core.md](docs/core.md)。
- **`@3pino/app-kit-web/shell`**: 画面の状態 `Shell`（トースト・確認・拡大表示・戻る操作の層）・タブのあるアプリの状態 `TabUi`・App.svelte の起動処理 `startAppShell()` と、部品 `shell/Toasts.svelte`・`shell/ConfirmDialog.svelte`。[docs/shell.md](docs/shell.md)。

## 配り方

ソースのまま配ります（ビルド済みの JS は出しません）。取り込む側の Vite が、TypeScript と Svelte を変換します。

- 依存: `@3pino/design-system`（見た目）・`@3pino/ui-kit-web`（部品と gesture）・`svelte` ^5.57。`@tauri-apps/api` は Tauri の呼び出しを使うときだけ（任意）。
- 取り込むときは、アプリの `vite.config.ts` の `optimizeDeps.exclude` に入れる（事前バンドルは JS だけを想定するため）。
- 試験の vitest で `vi.mock` を効かせるなら、`server.deps.inline` に入れる。

## 使い方の要点

アプリは起動の最初に次を 1 回呼ぶ（詳しくは [docs/core.md](docs/core.md)）:

```ts
import { configurePlatform } from '@3pino/app-kit-web/core/platform';
configurePlatform({ globalName: '__MYAPP_PLATFORM__' }); // Rust が入れる注入値の名前（既定 __APP_PLATFORM__）
```

## 開発

```sh
npm install
npm run check   # svelte-check（型と Svelte）
npm test        # vitest（jsdom の部品の試験を含む）
```

依存の `@3pino/design-system` と `@3pino/ui-kit-web` は、`package.json` の devDependencies にタグで固定しています（works の `check-pins` で最新にする）。隣のリポジトリの変更を試すときだけ `file:` にしてよく、push の前にタグに戻します。

## 持たないもの

チャット・通話・設定・サーバーとの通信・プラグインの仕組み・アプリのエラーの文言など、アプリ固有の言葉と形は入れません。アプリの側に残すものと理由は docs/core.md の最後。

## ライセンス

MIT（[LICENSE](LICENSE)）。

## その他の機能

- `@3pino/app-kit-web/updater`: アップデートの状態の機械（`Updater`）・判定（`updateCheck`）・裏の確認（`startUpdateWatch`。起動時・6 時間おき・フォーカス復帰で確認し、新しい版を 1 回だけ `notify(version)` で知らせる。保存キーは `keyPrefix` から作る。`startAppShell` からは自動で呼ばれない）・状態の型。仕組みへのインターフェースは `UpdateBackend`。GitHub のリリースと Tauri の updater を使うアプリは、`createGithubUpdateBackend({ repo: 'owner/name' })` または `createGithubUpdater({ repo: 'owner/name' })` で作れる（Android は 3pino/tauri-kit の `apk-updater` を呼ぶ。GitHub の API が上限（403・429）のときは、`latest_tag` でタグを読む。`@tauri-apps/plugin-updater`・`plugin-process`・`plugin-opener` が要る）。設定の「バージョン」の行とアップデートの表示・操作は `updater/UpdateSettings.svelte`（`<UpdateSettings {updater} appName="…" notify={…} />`。Section で包むのは置く側）。
- `@3pino/app-kit-web/settings`: 設定の 1 項目の部品（`SettingsField.svelte`）と、項目の決まり（`SettingBinding`・`SettingControl`）。読み書きはアプリが渡す。ホットキーの画面（`HotkeySettings.svelte`。節の折りたたみ（`groups` を渡したとき）・キーの記録（マウスの戻る／進むも。`options` で変えられる）・外す・既定に戻す・重なりの警告・行への追加（`rowExtra`））。操作の一覧・いまのキー・保存は props で渡す（決まりは `core/hotkeyBook`）。
- `@3pino/app-kit-web/android`: Android の権限の確認と「修正」（3pino/tauri-kit の `tauri-plugin-shizuku` を呼ぶ `shizuku`・`shizukuBackend`、文の `SHIZUKU_TEXT`・`fixErrorText`）。足りない設定は、設定画面へ案内せずに Shizuku で付ける。画面は `android/SettingChecks.svelte`（`<SettingChecks items={[{ id: 'battery', name: '電池の最適化の対象外' }]} notify={…} />`。「Android の権限」の 1 行（足りないときは circle-exclamation-point）を押すと項目ごとの確認が開き、足りないときは 1 つの「修正」。開いたとき・アプリに戻ったときに確認し直す）。画面を別のプロセスで動かすアプリは、`backend` に自分の経路（`SettingsBackend`）を渡す。
- `@3pino/app-kit-web/core/dropFiles`: OS のドロップ（Linux・Windows のネイティブのパス）の部品。Tauri の呼び出しは必要になったときに読む（peer の `@tauri-apps/api`・`@tauri-apps/plugin-fs`）。

Rust・Kotlin 側（`apk-updater`・`haptics`・`pinohub`・`shizuku`・単一インスタンス・デバイスの事実の注入など）は、[3pino/tauri-kit](https://github.com/3pino/tauri-kit)。tauri-kit に足すときの注意は、works の [docs/packages.md](https://github.com/3pino/works/blob/main/docs/packages.md#tauri-kit-に足すときの注意)。
