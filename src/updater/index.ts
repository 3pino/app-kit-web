// The base of updates: the states (types), the checks' timing and the badge (updateCheck) and the state machine
// (Updater). UpdateBackend is the interface to the mechanism; apps which use GitHub releases and Tauri's updater make
// it with createGithubUpdateBackend (others write their own).
export * from './types';
export * from './updateCheck';
export { Updater, type UpdateBackend, type UpdateConfirm, type UpdaterOptions } from './updater.svelte';
export { tauriRestartPlugin, type RestartPlugin, type UpdateStatus, type PrepareOutcome, type InstallOutcome, type RestartOutcome } from './restartPlugin';
export { createGithubUpdateBackend, createGithubUpdater, releasesUrl, latestApiUrl, type GithubUpdateBackendOptions } from './githubBackend';
