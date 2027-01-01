// The state of an update (read by the screens).

export type UpdateState =
  | { kind: 'idle' }
  | { kind: 'checking' }
  | { kind: 'latest' }
  | { kind: 'available'; version: string; notes: string | null }
  | { kind: 'permission' }
  | { kind: 'downloading'; downloaded: number; total: number | null }
  | { kind: 'installing' }
  /** `message` is for the screen. `unsaved`: the app could not save what must be kept and goes on. The same update can be tried again */
  | { kind: 'error'; message: string; unsaved?: boolean };

/** Tauri のアップデーター（デスクトップ）の取得の進み（plugin-updater の DownloadEvent と同じ形） */
export type DesktopDownloadEvent =
  | { event: 'Started'; data: { contentLength?: number | null } }
  | { event: 'Progress'; data: { chunkLength: number } }
  | { event: 'Finished' };

/** A desktop update that was found (the parts of plugin-updater's `Update` that are used) */
export type DesktopUpdate = {
  version: string;
  body?: string | null;
  downloadAndInstall(onEvent: (ev: DesktopDownloadEvent) => void): Promise<void>;
  close(): Promise<void>;
  // With tauri-plugin-update-restart, the app saves between the download and the install. A wrapper of `Update` passes
  // these on
  /** Linux: the resource of the `Update`, for the plugin's download of the deb */
  rid?: number;
  /** Windows */
  download?(onEvent: (ev: DesktopDownloadEvent) => void): Promise<void>;
  /** Windows: quits the app once the installer started */
  install?(): Promise<void>;
};

/** GitHub のリリース（Android の APK を探すため。形は GitHub の API の応答と同じ） */
export type AndroidRelease = {
  tag_name: string;
  body: string | null;
  assets: { name: string; browser_download_url: string }[];
};
