export { installDiagCapture, type DiagCaptureOptions } from './capture';
export { diagBackend, formatBytes, MAX_COPY_BYTES, parseSendError, sendErrorText } from './client';
export type {
  DiagBackend,
  DiagContextEntry,
  DiagLevel,
  DiagLogEntry,
  DiagProgress,
  DiagReportPreview,
  DiagSaveResult,
  DiagSendError,
  DiagSendErrorKind,
  DiagSendResult,
  DiagServerStatus,
} from './types';
