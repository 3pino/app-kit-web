import { invokeNative } from '../core/nativeInvoke';
import type {
  DiagBackend,
  DiagContextEntry,
  DiagLogEntry,
  DiagProgress,
  DiagReportPreview,
  DiagSaveResult,
  DiagSendError,
  DiagSendErrorKind,
  DiagSendResult,
  DiagServerStatus,
} from './types';

const call = <T>(cmd: string, args?: Record<string, unknown>) => invokeNative<T>('diag', cmd, args);

/**
 * Default report size ceiling matching `diag_log::CLIPBOARD_SAFE_REPORT_BYTES` (384 KiB UTF-8,
 * always <= 393,216 UTF-16 code units, within Android's ~1 MB UTF-16 clipboard limit with margin).
 */
export const MAX_COPY_BYTES = 384 * 1024;

/** Client-side timeout for `diag_server_status` so a hung resolver never locks action buttons. */
export const SERVER_STATUS_TIMEOUT_MS = 8_000;

/** Default backend wired to `3pino/tauri-kit`'s `tauri-plugin-diag`. */
export const diagBackend: DiagBackend = {
  writeBatch: (entries: DiagLogEntry[]) => call<void>('diag_write_batch', { entries }),
  setContext: (entries: DiagContextEntry[]) => call<void>('diag_set_context', { entries }),
  build: () => call<DiagReportPreview>('diag_build'),
  clear: () => call<void>('diag_clear'),
  save: (reportId: number) => call<DiagSaveResult>('diag_save', { reportId }),
  share: (reportId: number) => call<void>('diag_share', { reportId }),
  openSaved: () => call<void>('diag_open_saved'),
  serverStatus: () => call<DiagServerStatus>('diag_server_status'),
  send: (reportId: number) => call<DiagSendResult>('diag_send', { reportId }),
  progress: () => call<DiagProgress>('diag_progress'),
};

const KNOWN_ERROR_KINDS = new Set<DiagSendErrorKind>([
  'not_configured',
  'unsupported',
  'offline',
  'timeout',
  'too_large',
  'busy',
  'unauthorized',
  'bad_request',
  'in_flight',
  'report_expired',
  'server',
]);

/** Parses a structured error returned by `plugin:diag|diag_send`. */
export function parseSendError(err: unknown): DiagSendError | null {
  if (!err || typeof err !== 'object') return null;
  const obj = err as Record<string, unknown>;
  if (typeof obj.kind === 'string' && KNOWN_ERROR_KINDS.has(obj.kind as DiagSendErrorKind)) {
    return {
      kind: obj.kind as DiagSendErrorKind,
      status: typeof obj.status === 'number' ? obj.status : undefined,
      code: typeof obj.code === 'string' ? obj.code : undefined,
      message: typeof obj.message === 'string' ? obj.message : '',
    };
  }
  return null;
}

/** Maps a `diag_send` error to a concise Japanese message for toast display. */
export function sendErrorText(err: unknown): string {
  const parsed = parseSendError(err);
  if (!parsed) return '送信できませんでした';
  switch (parsed.kind) {
    case 'timeout':
      return '送信できませんでした: 時間切れ';
    case 'too_large':
      return '送信できませんでした: 容量の上限を超えています';
    case 'busy':
      return '送信できませんでした: 混み合っています';
    case 'offline':
      return '送信できませんでした: 接続できません';
    case 'unauthorized':
      return '送信できませんでした: 認証できません';
    case 'in_flight':
      return '送信中';
    default:
      return '送信できませんでした';
  }
}

/** Formats a byte count for the preview header (e.g. `1.8 KB`, `1.2 MB`). */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
