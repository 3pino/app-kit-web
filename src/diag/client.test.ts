import { describe, expect, it } from 'vitest';
import { formatBytes, MAX_COPY_BYTES, parseSendError, sendErrorText } from './client';

describe('diag client helpers', () => {
  it('formats byte counts clearly and exposes copy limit', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(1843)).toBe('1.8 KB');
    expect(formatBytes(2 * 1024 * 1024)).toBe('2.00 MB');
    expect(MAX_COPY_BYTES).toBe(512 * 1024);
  });

  it('parses and maps send errors to concise Japanese text', () => {
    expect(sendErrorText({ kind: 'timeout', status: 408, message: 'timeout' })).toBe('送信できませんでした: 時間切れ');
    expect(sendErrorText({ kind: 'too_large', status: 413, message: 'too large' })).toBe('送信できませんでした: 容量の上限を超えています');
    expect(sendErrorText({ kind: 'busy', status: 429, message: 'busy' })).toBe('送信できませんでした: 混み合っています');
    expect(sendErrorText({ kind: 'offline', message: 'network' })).toBe('送信できませんでした: 接続できません');
    expect(sendErrorText({ kind: 'in_flight', message: 'busy' })).toBe('送信中');
    expect(sendErrorText({ kind: 'report_expired', message: 'expired' })).toBe('送信できませんでした');
    expect(parseSendError('not-an-object')).toBeNull();
    expect(sendErrorText(new Error('unknown'))).toBe('送信できませんでした');
  });
});
