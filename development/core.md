# core（TypeScript の土台）

最終更新: v0.25.0

`@3pino/app-kit-web/core/<名前>` で読む。画面の部品（Svelte）は持たない。まとめて読む `@3pino/app-kit-web/core` は、下の表のうち `dropFiles` 以外を出す（個別に読むほうが依存が小さい）。

## 何がどこにあるか

| ファイル | 役目 | 注意 |
|---|---|---|
| `platform` | Rust（Tauri）が WebView に入れる OS の事実の読み方（`injectedPlatform`・`osName`・`isTauri`・`isAndroid`・`isLinuxDesktop`・`isDesktopWindowsOrLinuxTauri`） | グローバルの名前は `configurePlatform` で決める（下） |
| `storage` | `localStorage`・`sessionStorage` を包む（使えない環境で例外にしない）。`setItemOrThrow` は容量不足を呼び出し元へ返す | 直接の `localStorage` 利用は、アプリではこのモジュールにまとめる |
| `localKeys` | 登録された localStorage のキーの照合（`findRegisteredKey`）と、登録の 1 件の基本の型（`LocalKeyEntry<Kind>`） | 登録の表そのものはアプリが持つ。規則を試験で止める走査は `testing/localKeysScan`（下） |
| `nativeInvoke` | `invokeNative(plugin, cmd, args)` で Tauri のプラグインを呼ぶ | プラグイン名の型はアプリが決める（文字列） |
| `updateRestart` | 作業の登録と、更新で終了する前の保存・起動後の復元（tauri-kit の `tauri-plugin-update-restart`）。使い方は [README](../README.md#更新のときの終了と復元) | プラグインのフックは webview ごとに 1 組なので、アプリは `set_hooks` を直接呼ばない |
| `foreground` | ウィンドウに戻ったとき（focus・visibilitychange）に呼ぶ | 返り値で外す |
| `haptics` | `createHaptics({ isEnabled, subscribe? })` → `{ vibrate, sync, start }`。操作の合図の短い振動。Tauri の Android ではネイティブ（`tauri-plugin-haptics`。サイレント・集中モードでも止める）、それ以外は `navigator.vibrate` | `setHaptics(haptics.vibrate)` で `ui-kit-web` の部品の振動も同じにする。`start()` は起動時・前面復帰・設定変更で、設定をネイティブへ送る |
| `refreshGate` | 読み直しを最短の間隔で間引く | 失敗しても記録は残す |
| `semver` | 版の比較（`compareVersions`）。解釈できなければ null | `v` 付き・プレリリースを扱う |
| `escape` | Esc の順（上に開いているものを先に閉じる）の判定 | DOM の要素の有無は呼び出し側が渡す |
| `contextMenu` | WebView の右クリックのメニューを止める（入力欄の中は残す） | 文書全体で 1 回 |
| `externalLink` | Tauri で既定のブラウザへ開くリンクの判定 | 別のオリジンの http(s) のみ。`preventDefault` 済みの操作は開かない |
| `viewport` | `--app-height`（キーボードで縮む高さ）・ピンチなどの拡大を止める | |
| `clipboard` | 文字列をクリップボードへ（Clipboard API が無ければ `execCommand`） | ユーザー操作の中から呼ぶ |
| `dropGuard` | ファイルのドロップで WebView が移動するのを止める | 文字のドロップは残す |
| `dropFiles` | OS からのファイル・フォルダのドロップ（`listenNativeDrop`・`readDroppedFiles`・`listenOsDrop`・`osDropEntries`・`entriesFromDropRoots` など） | 下の「OS のドロップ」 |
| `zoom` | 拡大・移動の計算（純粋関数。`clampView`・`pinchView`・`isDoubleTap` など） | 状態は持たない |
| `zoomGesture` | 要素にピンチ・ダブルタップ・Ctrl+ホイールを付ける（Svelte の action） | `zoom` を使う |
| `swipe` | 横のスワイプの判定（`swipeOffset`・`swipeTriggered`・`atScrollEnd`） | `@3pino/ui-kit-web/gesture` を使う |
| `backNav` | Android の戻るを WebView の履歴経由でアプリの `back()` へつなぐ（`startBackNav`）。Alt+← の判定（`isBackKey`） | 戻れる回数 `depth()` も渡す |
| `pasteSource` | 貼り付けの経路（Android の notifier か、Linux のネイティブか）を 1 回読んで返す | `platform` を使う |
| `hotkeys` | ホットキーの文字（`Ctrl+Shift+Tab`・マウスの戻る／進む `Mouse4`／`Mouse5`）と、キー・マウスのイベントの対応（`hotkeyFromEvent`・`matchesHotkey`・`normalizeHotkey`・`formatHotkey`・`worksWhileTyping` など）。照合・正規化の関数は、最後の引数に `HotkeyOptions` を取れる（省くと既定。下の「ホットキーの決まり（HotkeyOptions）」） | — |
| `hotkeyBook` | 操作ごとの既定と、利用者が変えた分の決まり（`parseOverrides`・`effectiveKeys`・`overrideOf`・`addKey`・`removeKey`・`findConflicts`）。保存先と画面は持たない（アプリが `Overrides` を読み書きする）。キーを正規化する関数は `HotkeyOptions` を最後の引数に取る | `settings/HotkeySettings.svelte` が画面 |
| `configFile` | ファイルに置く設定の共通補助（`subscribeConfigFile`・`createDebouncedWriter`・`importLegacyConfigOnce`）。`works-config-changed` / `works-config-error` の購読、自己書き込みのデバウンス（`merge` 可・`onError` 必須）・直列化、取り込み済みの印（`markerKey`）と tombstone を尊重する `localStorage` からの一度きりの取り込み | 既定では `localStorage` を削除しない（`keepLegacy: false` のみ削除）。終了時は `flush()`、外部編集の反映時は `cancel()` を呼ぶ。ファイルが読めない・壊れている場合、`read` は `absent` を返さず例外にする |

### ホットキーの決まり（HotkeyOptions）

アプリは次を選ぶ（`core/hotkeys` の型）:

| オプション | 既定 | 意味 |
|---|---|---|
| `meta` | `'fold'` | `'separate'` にすると Meta（Windows キー・Cmd）を Ctrl と別の修飾キー（`Meta`）として扱う。並びは Mod・Meta・Alt・Shift |
| `ctrl` | `'Ctrl'` | `'Mod'` にすると、記録と正規化の出力で Ctrl を `Mod` と書く（プラグインの manifest と同じ書き方）。表示はどちらも `Ctrl` |
| `letters` | `'code'` | `'key-then-code'` にすると、英字・数字を押した文字でも当てる（だめならキーの位置）。記録は常に位置 |
| `plus` | `'literal'` | `'Plus'` にすると `+` キーを `Plus` と書く（`Ctrl+Plus`）。既定は `Ctrl++` |

- `worksWhileTyping(text, { functionKeys?, …HotkeyOptions })`: 入力欄で文字を打っている間に働かせてよいか。Ctrl・Alt・（separate のとき）Meta を含むものは働く。`functionKeys: true` なら F1〜F24 も働く。
- `HotkeySettings` の `hotkeys`（同じ決まり）と `options`（`mouse`・`escapeCancels`・`labels`・`conflictText`・`sequences`・`search`）。
- **連続して押すキー**（`G G`・`Ctrl+K Ctrl+C`）: `normalizeHotkey` は空白区切りの連続を扱う。`matchesHotkey` は、押したキー（この関数が見たイベント。同じイベントは 1 回と数える・押しっぱなしの繰り返しと修飾キーのみの入力は数えない）を順につないで当てる。時間では切れない。合わなくなったら途中の並びを捨てて、そのキーから照合する。途中の並びは、クリック・ウィンドウの切り替え・キーを押していないときのフォーカスの移動・キーを記録するダイアログの表示で捨てる（`resetHotkeySequence` でも捨てられる）。`matchesIgnoringShift` は連続を見ない。表示は `G → G`。この照合を通すイベントは、使う側で、すべてのキー押しをこの関数に通すこと（読まれなかった押しは控えに入らない）。`registerHotkeySequences(keys)` には、アプリで使っているキーを全部渡す（設定が変わるたびに渡し直す）。連続のキーの途中（`G H` の `G` のあとの `H`）は、1 回のキー（`H`）には当てない。並びの先頭と同じキーがあるとき（`G` と `G G`、`Ctrl+K` と `Ctrl+K Ctrl+S`）は、そのキーが押すたびに動き、連続のキーは動かない（`shadowedHotkeys` が動かないものを返し、`HotkeySettings` は行に警告を出す）。`HotkeySettings` の `options.sequences` を真にすると、「＋」で `settings/KeyRecordDialog.svelte` を開き、押したキーを順に並べる。`options.search` を真にすると、一覧の上に、操作の名前・説明・キーで絞る検索欄を出す。`groups` を省くと節を作らず一列に出す。`HotkeyItem` は `description`・`icon` を持てる。`rowExtra`（Snippet）は、操作の行の下に操作ごとの内容を足す（アプリ固有の編集などに使う）。
- **キーを記録するダイアログ**（`settings/KeyRecordDialog.svelte`）: 記録した並び（`children`）と「クリア」「キャンセル」「記録終了」を出す。何をどう記録するかは使う側が決める（`onkeydown`・`onkeyup`・`onreset`）。Enter・Esc だけを押し、ボタンが塗られきってから（0.6 秒）離すと「記録終了」「キャンセル」になる。短く押す・修飾キーと押す・押しながら他のキーを押す場合は、他のキーと同じに使う側へ渡す。
- `overrideOf` と `removeKey` は、書き方が違っても同じキーとみなす（`['ctrl+t']` と `['Ctrl+T']` は同じ）。

### OS のドロップ（dropFiles）

- Tauri の API は使うときに読む（`@tauri-apps/api`。パスを `File` にする `readDroppedFiles` は `@tauri-apps/plugin-fs`）。
- Linux のフォルダのドロップ（`listenOsDrop`・`osDropEntries` など）は、アプリの Rust 側が `os-drop` イベントと `os_drop_list`・`os_drop_read`・`os_drop_release` コマンドを持つ必要がある。
- Windows は HTML5 のドロップを使う（`dropRootsOf` をドロップのイベントの中で呼び、`entriesFromDropRoots` で平らにする）。

## アプリの接続

### 1. Rust の注入値の名前（platform）

Tauri の Rust 側が `window.<名前>` にデバイスの事実を入れる。その名前を、アプリの起動の最初に教える:

```ts
import { configurePlatform } from '@3pino/app-kit-web/core/platform';
configurePlatform({ globalName: '__MYAPP_PLATFORM__' }); // 既定は __APP_PLATFORM__
```

- 名前は `globalThis` の `Symbol.for` の枠に置くので、同じモジュールが二重に読まれても、どちらも同じ名前を見る。
- 注入が無い・形が違うときは、UA から推測する（`injectedPlatform()` は null）。
- tauri-kit の `with_platform` を使うときは、Rust 側とそろえる（tauri-kit の既定の名前は `__APP_PLATFORM__`）。

### 2. localStorage のキーの登録

アプリは、使うキーの一覧（名前・所有者・種類）を持ち、`findRegisteredKey(list, key)` で照合する。接頭辞（例: `myapp.`）は一覧の中に書く（`prefix: true` で始まりのキーを表す）。試験で「登録の無いキーを使っていない」を確認するのは、アプリの側の仕事。

### 3. プラグインの呼び出し

`invokeNative('<プラグイン名>', '<コマンド>', args)`。`@tauri-apps/api/core` は初めて呼ぶときに読むので、Tauri 以外の環境で読んでも落ちない（呼べばエラー）。

### 4. 戻る操作

`startBackNav({ depth, back }, history, window, { depthKey })` を起動時に 1 回呼び、`depth()` が変わるたびに返り値の `sync()` を呼ぶ。`depth()` の回数分の WebView の履歴を積み、戻る操作で `back()` を呼ぶ。`depth()` が 0 のときは、Android の既定の動作でアプリが裏に回る。`startAppShell`（[shell.md](shell.md)）を使うアプリは自分で呼ばない。

## 持っていない（アプリの側に残すもの）

- 送り主の表示・チャット・通話・設定の中身と保存先・プラグインの仕組み・サーバーとの通信。
- Android のシステムバー（`plugin:system-bars`）・診断ログ（`disnans.diagLog`・notifier の Kotlin 側）: アプリごとの Tauri プラグインと結び付いている。
- 日付・サイズの書式（`format`）: アプリ側が持つ。
- エラーの文言（`errors`）・Enter キーの動作（`enterKeys`）・画面の向き（`orientation`）・画面の遷移の履歴（`navHistory`）: アプリの言葉・形そのもの。

## 試験の道具（testing）

`@3pino/app-kit-web/testing/<名前>`。アプリの**試験のみ**で使う（Node の `fs` を使う。画面のコードからは読まない）。

- `localKeysScan`: localStorage の規則を止める走査。`readSourceFiles(srcDir, { skipDirs, extensions })` でソースを読み、`directStorageUses(files, allowed)`（直接の `localStorage` の使い）・`unregisteredKeys(files, '<接頭辞>.', LOCAL_KEYS)`（登録に無いキー）・`duplicateKeys(LOCAL_KEYS)`（二重の登録）が、問題の行を返す。アプリの試験は `expect(…).toEqual([])` で止める。
- `overflowScan`: `.svelte`・`.css` に自前の `overflow` / `overflow-x` / `overflow-y`（`auto`・`scroll`）が無いことを確認する走査（`@3pino/design-system` の `.scroll`・`.scroll-x` を使う）。`findScrollOverflows(srcDir, { skipDirs })` が問題の行を返す。
