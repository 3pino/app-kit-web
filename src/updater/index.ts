// アップデートの土台: 状態（types）・判定（updateCheck）・裏の確認（updateWatch）・状態の機械（Updater）。仕組みへの口は UpdateBackend（アプリが作る）。
export * from './types';
export * from './updateCheck';
export * from './updateWatch';
export { Updater, type UpdateBackend } from './updater.svelte';
