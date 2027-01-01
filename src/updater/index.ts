// The base of updates: the states (types), the checks' timing and the badge (updateCheck) and the state machine
// (Updater). UpdateBackend is the interface to the mechanism; createGithubUpdateBackend makes one for GitHub releases
// and Tauri's updater.
export * from './types';
export * from './updateCheck';
export * from './failure';
export { Updater, type UpdateBackend, type UpdateConfirm, type UpdaterOptions } from './updater.svelte';
export { tauriRestartPlugin, type RestartPlugin, type UpdateStatus, type PrepareOutcome, type InstallOutcome, type RestartOutcome } from './restartPlugin';
export { createGithubUpdateBackend, createGithubUpdater, releasesUrl, latestApiUrl, type GithubUpdateBackendOptions } from './githubBackend';
