# Rust / Tauri 側の共有（`3pino/tauri-kit`）

`3pino/tauri-kit` は、1 リポジトリの workspace（`crates/*`）で、Rust の crate と、その Kotlin/gradle を plugin ごとに同梱する。crates.io には出さず、git 依存（タグ指定）で取り込む。

## 移したもの

| crate | 中身 | 使うアプリ |
| --- | --- | --- |
| `tauri-kit` | `BuilderExt`（単一インスタンス・更新の登録・デバイスの事実の注入）、`open_devtools` | disnans・offsave（fixplor は注入と更新の登録だけ） |
| `tauri-plugin-apk-updater` | Android で、GitHub Releases の APK を取って、インストーラーを開く | 3 アプリ |
| `tauri-plugin-haptics` | Android で、操作の合図の短い振動（設定・サイレント・集中モードで止める） | disnans・fixplor |

JS 側の口は、この土台に置いてある（`updater` の `createGithubUpdateBackend`、`core/haptics` の `createHaptics`、`core/dropFiles` など）。口は Tauri の plugin 名（`plugin:apk-updater|…`、`plugin:haptics|…`）に依存するので、Rust と JS は版を揃えて上げる。使い方と版は tauri-kit の README と works の `docs/packages.md`。

## まだ移していないもの

disnans の `app/src-tauri` にある。

- `plugins/system-bars`（約 2.3k 行）: ステータスバー・ナビゲーションバーの明暗、ナビゲーションバーの表示、没入モード
- `src/os_drop*.rs`（約 1.2k 行）: OS のドロップ（Linux・Windows）。`os_drop_walk`（約 850 行）は、試験ごと移す
- `plugins/notifier` の `clipboard_image`

他のアプリが必要とするかを、先に決める。

## 移すときの注意

1. plugin 識別子と permissions の名前は、共有の名前にする。変えると、インストール済みの版の呼び出しが変わる（破壊的）
2. リポジトリ名・署名などアプリごとのものは、`tauri.conf.json` の `plugins.<識別子>` で渡す（`apk-updater` の `repo` が例）
3. Linux・Windows の差は cfg で閉じる
4. CI: gstreamer などの Rust の依存が無い環境では、disnans の `app/src-tauri` を通せない（既存の制約）。tauri-kit 単体の CI は、この依存を含まない
5. 注入するグローバル名は、既定が `__APP_PLATFORM__`。disnans（`__DISNANS_PLATFORM__`）と fixplor（`__FIXPLOR_PLATFORM__`）は、アプリごとの名前のまま
6. Kotlin の試験は、取り込むアプリの Android プロジェクトで `./gradlew :tauri-plugin-<名前>:testDebugUnitTest`
