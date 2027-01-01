# @3pino/app-kit-web

最終更新: v0.29.0

3pino のアプリの土台（Svelte 5 / TypeScript）。プラットフォームの判定・ストレージ・Tauri のプラグインの呼び出し・画面の戻る操作・トースト・確認など、どのアプリでも同じ部分を置きます。使っているアプリと、他の共通パッケージとの分担は、works の [docs/packages.md](https://github.com/3pino/works/blob/main/docs/packages.md)。

- **`@3pino/app-kit-web/core`（と `core/<名前>`）**: 画面に依らない TypeScript。Svelte の部品は持たない。一覧と各モジュールの役目は [development/core.md](development/core.md)。
- **`@3pino/app-kit-web/shell`**: 画面の状態 `Shell`（トースト・確認・拡大表示・戻る操作の層）・タブのあるアプリの状態 `TabUi`・App.svelte の起動処理 `startAppShell()` と、部品 `shell/Toasts.svelte`・`shell/ConfirmDialog.svelte`。[development/shell.md](development/shell.md)。
- **`@3pino/app-kit-web/updater`**: アップデートの状態を管理する `Updater`・判定（`updateCheck`）・状態の型と、部品 `updater/UpdateSettings.svelte`（`<UpdateSettings {updater} appName="…" notify={…} />`。設定の「バージョン」の行と更新の操作。Section で包むのは置く側）。仕組みへのインターフェースは `UpdateBackend`。確認・ダウンロード・インストールの失敗は、画面には決まった日本語の文を出し、原因は `console.warn` に出す（診断ログに原文を残すには、アプリがコンソールを取り込む）。`createGithubUpdateBackend` は、段階と種類を `update-failed stage=check kind=http status=500` の形で診断ログ（`tauri-plugin-diag`）にも書く。値は決まった語と HTTP・OS の番号のみで原文を含まないので、原文を記録しないアプリもそのまま残せる（語の一覧は `UPDATE_STAGES`・`UPDATE_FAILURE_KINDS`）。GitHub のリリースと Tauri の updater を使うアプリは、`createGithubUpdateBackend({ repo: 'owner/name' })` か `createGithubUpdater({ repo: 'owner/name' })` で作れる（`@tauri-apps/plugin-updater`・`plugin-process`・`plugin-opener` を使う。Android は 3pino/tauri-kit の `apk-updater` を呼び、GitHub の API に接続できないときと上限（403・429）のときは `latest_tag` でタグを読む）。更新で保存して終了し、元の状態に戻す方法は、下の「更新のときの終了と復元」。
- **`@3pino/app-kit-web/settings`**: 設定の 1 項目の部品（`settings/SettingsField.svelte`）と、項目の型（`SettingBinding`・`SettingControl`）。`select` の項目は ui-kit-web の `Select`（Android では欄の近くに開くメニュー）で表示する。読み書きはアプリが渡す。ホットキーの画面（`settings/HotkeySettings.svelte`。節の折りたたみ（`groups` を渡したとき）・キーの記録（マウスの戻る／進むも。`options` で変えられる）・外す・既定に戻す・重なりの警告・行への追加（`rowExtra`））は、操作の一覧・いまのキー・保存を props で受ける（規則は `core/hotkeyBook`）。キーを記録するダイアログは `settings/KeyRecordDialog.svelte`。
- **`@3pino/app-kit-web/android`**: Android の権限の確認と「修正」（3pino/tauri-kit の `tauri-plugin-shizuku` を呼ぶ `shizuku`・`shizukuBackend`、表示する文の `SHIZUKU_TEXT`・`fixErrorText`）。足りない設定は、設定画面へ案内せずに Shizuku で付ける。画面は `android/SettingChecks.svelte`（`<SettingChecks items={[{ id: 'battery', name: '電池の最適化の対象外' }]} notify={…} />`。「Android の権限」の行を押すと項目ごとの確認が開き、不足があれば「修正」を表示する。開いたとき・アプリに戻ったとき・項目が変わったときに確認し直す。`reveal` を付けると、不足があるときは項目を開いて表示する）。画面を別のプロセスで動かすアプリは、`backend` に自分の経路（`SettingsBackend`）を渡す。使っている機能に必要な権限の監視は `android/permissionWatch` の `startPermissionWatch`（不足をナビの印などに使う。同じ一覧を Pinohub に渡し、アプリを開いていない間は Pinohub が通知する）。
- **`@3pino/app-kit-web/pinohub`**: Pinohub の状態の購読（`watchPinohubServer`）と、画面の中央に出す接続の状態の部品 `pinohub/ConnectionState.svelte`（3pino/tauri-kit の `tauri-plugin-pinohub` を呼ぶ）。[development/pinohub.md](development/pinohub.md)。
- **`@3pino/app-kit-web/dev`**: 開発者 CLI の WebView 側（`captureDom`・`startDevCliBridge`）。`mobile` を渡さないアプリは非対応を返す。`startDevCliBridge` を呼んだ後の警告とエラーは、`3pino-works dev <app> logs` で読める。
- **`@3pino/app-kit-web/diag`**: 診断ログの WebView 記録と画面（3pino/tauri-kit v0.12.0 以降の `tauri-plugin-diag` を呼ぶ）。`installDiagCapture()` で `console.info/warn/error`・未捕捉エラー・ライフサイクルを記録し（元の `console` の動作は変えず、再帰と大量出力を抑止し、エラー・`hidden`・`freeze`・`pagehide` は即座に送信）、`mode: 'allowlist'` で本文を記録しない運用にも対応します。`full` では `console` とエラーの本文を記録するので、設定やデータの中身を `console` に出さないでください（JSON の解析の例外が引用する部分のみ、伏せて記録します）。画面は `diag/DiagnosticsRow.svelte`（設定の「アプリについて」に置く行）と `diag/DiagnosticsPage.svelte`（`ui-kit-web` の `Page` を使用。`作成`・プレビュー・`サーバーに送信`・`共有`/`保存`・`コピー`・削除確認・WebView 文脈の `context`・アプリ固有行の `extra` スロット）。`サーバーに送信` はサーバーが `reports: true` を返し接続できるときのみ表示し、確認が 8 秒で返らないときはサーバー無しとして扱います。確認中も`共有`/`保存`・`コピー`は押せます（`サーバーに送信`は行の最後に現れるので、他のボタンは動きません）。レポートは`作成`を押したときにのみ作ります（開いただけでは作りません）。削除は、開いた直後も、作成中もできます（作成中のレポートは捨てます）。コンポーネントの `refresh()` は、作ってあるレポートを再作成します（まだ無ければ何もしません）。レポート本文の上限は `tauri-plugin-diag` 側で 384 KiB（UTF-16 で 40 万文字未満）に揃えているため、`コピー` は常に表示されます。画面遷移に `watchSubSlide` と `backNav` を使うアプリでは、サブ画面を開いている間を戻る操作の段数に含めてください。
- **`@3pino/app-kit-web/theme`**: 全アプリ共通のテーマ（3pino/tauri-kit の `tauri-plugin-theme` を呼ぶ）。`new ThemeStore('<アプリの id>')` の `start()` を、最初の画面より前に呼ぶ。`<html>` に `data-app` を付け、テーマの CSS を本体より後に適用して、ファイルと選択の変更を反映する。Android は画面に戻ったときに読み直す。設定には `theme/ThemeRow.svelte`（「テーマ」の行。`<ThemeRow {theme} onclick={…} />`）を置き、押したら `theme/ThemePage.svelte`（`<ThemePage {theme} onback={…} />`。子の要素は一覧の下に出る）を表示する。テーマを選択できない所では何も出さない。
- **`@3pino/app-kit-web/testing/<名前>`**: アプリの試験で使う走査。[development/core.md](development/core.md#試験の道具testing)。

Rust・Kotlin 側（`apk-updater`・`diag`・`haptics`・`pinohub`・`shizuku`・単一インスタンス・デバイスの事実の注入など）は、[3pino/tauri-kit](https://github.com/3pino/tauri-kit)。tauri-kit に足すときの注意は、works の [docs/packages.md](https://github.com/3pino/works/blob/main/docs/packages.md#tauri-kit-に足すときの注意)。

## 配り方

ソースのまま配ります（ビルド済みの JS は出しません）。取り込む側の Vite が、TypeScript と Svelte を変換します。

- 取り込み方: `package.json` に `"@3pino/app-kit-web": "github:3pino/app-kit-web#v0.30.4"` のようにタグで固定する。
- 依存（peer）: `@3pino/design-system`（見た目）・`@3pino/ui-kit-web`（部品と gesture）・`@lucide/svelte`・`svelte` ^5.57。`@tauri-apps/api` と `@tauri-apps/plugin-*`（`fs`・`opener`・`process`・`updater`）は、使う機能があるときのみ（任意）。
- 取り込むときは、アプリの `vite.config.ts` の `optimizeDeps.exclude` に入れる（事前バンドルは JS のみを想定するため）。
- 試験の vitest で `vi.mock` を効かせるなら、`server.deps.inline` に入れる。

## 使い方の要点

Rust が入れる注入値の名前が既定（`__APP_PLATFORM__`）と違うアプリは、起動の最初に次を 1 回呼ぶ（詳しくは [development/core.md](development/core.md#アプリの接続)）:

```ts
import { configurePlatform } from '@3pino/app-kit-web/core/platform';
configurePlatform({ globalName: '__MYAPP_PLATFORM__' });
```

## 更新のときの終了と復元

[tauri-kit の `tauri-plugin-update-restart`](https://github.com/3pino/tauri-kit#tauri-plugin-update-restart-の使い方) を入れたアプリは、更新のボタンを押すと、保存してから更新し、新しい版で元の状態に戻ります。通話などの途中のときのみ、確認を求めます。プラグインの無いアプリは、保存も確認もせずに入れます。

1. アプリに、プラグインと権限 `update-restart:default` を足します。
2. `Updater` に、確認の関数を渡します。無いと、作業の途中の更新はエラーになります。

   ```ts
   export const updater = createGithubUpdater({ repo: '3pino/offsave', confirm: ui.confirm });
   ```

   `new Updater(backend, supported, { confirm })` でも、後から `updater.confirm` に入れても渡せます。
3. 戻すものと作業を、起動のときに渡します。

   ```ts
   import { updateRestart } from '@3pino/app-kit-web/core/updateRestart';

   updateRestart.tabs(ui); // TabUi のタブ
   updateRestart.screen('settingsSub', () => ui.settingsSub, (sub) => (ui.settingsSub = sub));
   updateRestart.keep('draft', () => chat.draft || null, (text) => (chat.draft = text));
   updateRestart.work('send', true); // 終わったら false
   updateRestart.interrupt(() => call.end()); // 終了の前の中断
   ```

| 関数 | 使い方 |
| --- | --- |
| `keep(名前, 保存, 復元, 背景の保存?)` | 下書き・未送信・未保存の内容を、更新をまたいで残します。復元した後の保存は、アプリが行います。必要な間は、保存のたびに返します。無ければ `null` |
| `screen(名前, 保存, 復元, 背景の保存?)` | サブ画面などの画面の状態。10 分より後の起動では戻りません |
| `tabs(ui)` | `TabUi` のタブ。画面の状態と同じ扱いです |
| `work(種類, 途中か)` | `call`・`send`・`transfer`・`files`・`download`・`unsaved`・`display` |
| `interrupt(関数)` | 保存の後、終了の前に実行します |
| `changed()` | 背景にある間に、`keep`・`screen` の内容が変わったときに呼びます（送信やアップロードの完了など）。前面では何もしません |
| `start()` | それまでに渡した内容の復元が終わるのを待ちます。更新の後の再起動なら `true`。登録は、`keep`・`screen`・`tabs`・`interrupt` を呼ぶと自動で始まります |

- 名前と値の形は、旧版が保存したものを新版が読めるように保ちます。値は JSON にできるものにします。
- 画面より長く持つ内容は、画面の部品ではなく、ストアで渡します。外した（返り値の関数を呼んだ）内容は保存しません。
- 復元は起動の直後に呼びます。同じ内容を保存先から読み込むストアは、復元の中で読み込みを待ってから反映します。
- `keep` の保存が例外になるか 3 秒で終わらないときは、終了しません（「入力中の内容を保存できません」と出て、「アップデート」でやり直せます）。保存できない場合は、`null` を返さずに例外にします。
- `screen`・`tabs` の保存が失敗するか 3 秒で終わらないときは、その内容を除いて終了します。
- 背景のアプリは、WebView が動かず、保存に答えられないことがあります。背景に移るときと `changed()` のたびに、内容を先にプラグインへ渡します。対象は、`tabs` と、「背景の保存」を渡した内容です。渡さない `screen` は除きます。渡さない `keep` があるアプリは、何も渡さず、これまでどおり答える必要があります。「背景の保存」では、待ち合わせと、画面に見える変更をしません。保存できなかった `keep` は、名前と例外の `name` をアプリのログに残します（本文は、利用者が書いた内容を含みうるので、渡しません）。`tauri-plugin-update-restart` は、tauri-kit v0.16.0 以降が必要です。
- Linux で、入れた後・再起動の前の処理があるアプリは、`UpdateBackend` の `afterInstall` に書きます。
- `checkDesktop` の返り値を作り替えるアプリは、`rid`・`download`・`install` も渡します。

Android は、アプリを終了せず、保存して中断してから、`apk-updater` で入れ替えます。入れ替わった後のアプリの起動は、このパッケージでは行いません。

- ダウンロードの後に保存して中断し、インストールします。ダウンロードの間に始まった作業は、保存の前にもう一度確認します。インストールの後にも、もう一度保存します。
- `update_download` の無い Pinohub（v0.3.16-beta.10 以前）に頼む場合は、ダウンロードとインストールを分けられません。その前と後の 2 回保存し、ダウンロードの間に始まった作業は、確認せずに入れ替わるときに終了します。
- `UpdateBackend` を自分で作るアプリは、`downloadAndroid`・`installAndroid` を渡すと分かれます。
- アプリは動作し続けるので、`interrupt` は作業のみを終えて、使える状態のままにします（中断した送信は、画面でも未送信にします）。2 回呼ばれるので、作業が無いときは何もしないようにします。
- 常駐の再開（`MY_PACKAGE_REPLACED`）は、アプリが行います。

## 開発

```sh
npm install
git config core.hooksPath .githooks   # 一度だけ。commit の前に誤字、push の前に CI の検査（コンパイルの要らないもの）を動かす
npm run check   # svelte-check（型と Svelte）
npm test        # vitest（jsdom の部品の試験を含む）
```

依存の `@3pino/design-system` と `@3pino/ui-kit-web` は、`package.json` の devDependencies にタグで固定しています（works の `check-pins` で最新にする）。隣のリポジトリの変更を試すときのみ `file:` にしてよく、push の前にタグに戻します。

## 持たないもの

チャット・通話・設定の中身と保存先・サーバーとの通信・プラグインの仕組み・アプリのエラーの文言など、アプリ固有の言葉と形は入れません。詳しくは [development/core.md](development/core.md#持っていないアプリの側に残すもの)。

## ライセンス

MIT（[LICENSE](LICENSE)）。
