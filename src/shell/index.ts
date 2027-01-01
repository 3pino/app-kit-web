// アプリの土台の画面の状態（トースト・確認・拡大表示・戻る操作）。部品は別に読む:
// `@3pino/app-kit-web/shell/Toasts.svelte`・`@3pino/app-kit-web/shell/ConfirmDialog.svelte`
export { Shell, type ShellToast, type ShellConfirm } from './shell.svelte';
export { TabUi, MOBILE_QUERY } from './tabUi.svelte';
export { startAppShell, isDevtoolsKey, backNavActive, type AppShellOptions } from './appShell.svelte';
