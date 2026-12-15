// アプリの土台の画面の状態（トースト・確認・拡大表示・戻る操作）。部品は別に読む:
// `@3pino/app-kit-web/shell/Toasts.svelte`・`@3pino/app-kit-web/shell/ConfirmDialog.svelte`
export { Shell, type ShellToast, type ShellConfirm } from './shell.svelte';
// タブのあるアプリの画面の状態（いまのタブ・モバイルの幅・戻る操作で閉じる層）
export { TabUi, MOBILE_QUERY } from './tabUi.svelte';
// App.svelte の起動処理（画面の高さ・拡大・右クリック・更新・外部リンク・開発者ツール・戻る操作）
export { startAppShell, isDevtoolsKey, backNavActive, type AppShellOptions } from './appShell.svelte';
