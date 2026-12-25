export type DiagLevel = 'info' | 'warn' | 'error';

export type DiagLogEntry = {
  level: DiagLevel;
  scope: string;
  message: string;
};

export type DiagContextEntry = {
  key: string;
  value: string;
};

export type DiagReportPreview = {
  reportId: number;
  filename: string;
  bytes: number;
  truncated: boolean;
  createdAt: string;
  text: string;
};

export type DiagServerStatus = {
  configured: boolean;
  supported: boolean;
  offline: boolean;
};

export type DiagSaveResult = {
  filename: string;
  saved: boolean;
};

export type DiagSendResult = {
  id: string;
  createdAt: number;
  expiresAt: number;
};

export type DiagSendErrorKind =
  | 'not_configured'
  | 'unsupported'
  | 'offline'
  | 'timeout'
  | 'too_large'
  | 'busy'
  | 'unauthorized'
  | 'bad_request'
  | 'in_flight'
  | 'report_expired'
  | 'server';

export type DiagSendError = {
  kind: DiagSendErrorKind;
  status?: number;
  code?: string;
  message: string;
};

export type DiagProgress = {
  active: boolean;
  percent: number | null;
  label: string;
};

/**
 * Interface matching `3pino/tauri-kit`'s `tauri-plugin-diag` commands.
 * `send`, `save`, and `share` accept only `reportId` so previewed and exported content
 * are always identical.
 */
export interface DiagBackend {
  writeBatch(entries: DiagLogEntry[]): Promise<void>;
  setContext(entries: DiagContextEntry[]): Promise<void>;
  build(): Promise<DiagReportPreview>;
  clear(): Promise<void>;
  save(reportId: number): Promise<DiagSaveResult>;
  share(reportId: number): Promise<void>;
  openSaved(): Promise<void>;
  serverStatus(): Promise<DiagServerStatus>;
  send(reportId: number): Promise<DiagSendResult>;
  progress(): Promise<DiagProgress>;
}
