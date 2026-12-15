// アップデートの土台: 状態（types）・判定（updateCheck）・裏の確認（updateWatch）・状態の機械（Updater）。仕組みへのインターフェースは UpdateBackend。
// GitHub のリリースと Tauri の updater を使うアプリは、createGithubUpdateBackend で作れる（そうでなければ、アプリが作る）。
export * from './types';
export * from './updateCheck';
export * from './updateWatch';
export { Updater, type UpdateBackend } from './updater.svelte';
export { createGithubUpdateBackend, createGithubUpdater, releasesUrl, latestApiUrl, type GithubUpdateBackendOptions } from './githubBackend';
