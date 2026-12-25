// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installDiagCapture } from './capture';
import type { DiagLogEntry } from './types';

describe('installDiagCapture', () => {
  const origInfo = console.info;
  const origWarn = console.warn;
  const origError = console.error;
  const origLog = console.log;
  let uninstall: (() => void) | undefined;

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    uninstall?.();
    uninstall = undefined;
    console.info = origInfo;
    console.warn = origWarn;
    console.error = origError;
    console.log = origLog;
    vi.useRealTimers();
  });

  it('preserves original console behavior and batches entries', async () => {
    const seen: unknown[][] = [];
    console.warn = (...args: unknown[]) => {
      seen.push(args);
    };
    const batches: DiagLogEntry[][] = [];
    const writeBatch = vi.fn(async (entries: DiagLogEntry[]) => {
      batches.push(entries);
    });

    uninstall = installDiagCapture({ writeBatch, flushMs: 200, captureLifecycle: false });
    console.warn('hello', 42);
    expect(seen).toEqual([['hello', 42]]);
    expect(writeBatch).not.toHaveBeenCalled();

    vi.advanceTimersByTime(250);
    expect(writeBatch).toHaveBeenCalledTimes(1);
    expect(batches[0]).toEqual([{ level: 'warn', scope: 'console', message: 'hello 42' }]);
  });

  it('deduplicates repeated entries and caps per window', async () => {
    console.error = () => {};
    const batches: DiagLogEntry[][] = [];
    const writeBatch = vi.fn(async (entries: DiagLogEntry[]) => {
      batches.push(entries);
    });

    uninstall = installDiagCapture({
      writeBatch,
      flushMs: 100,
      dedupMs: 2000,
      maxPerWindow: 2,
      windowMs: 10_000,
      captureLifecycle: false,
    });

    for (let i = 0; i < 5; i++) {
      console.error('same failure');
    }
    vi.advanceTimersByTime(150);
    const flat = batches.flat();
    expect(flat.filter((e) => e.message === 'same failure')).toHaveLength(1);
    expect(flat.some((e) => e.message.includes('suppressed 4'))).toBe(true);
  });

  it('prevents infinite recursion when writer logs or throws', async () => {
    const origErrSpy = vi.fn();
    console.error = origErrSpy;

    const writeBatch = vi.fn(async () => {
      console.error('recursive error from writer');
      throw new Error('writer failed');
    });

    uninstall = installDiagCapture({ writeBatch, flushMs: 50, captureLifecycle: false });
    console.error('initial');
    vi.advanceTimersByTime(60);
    await Promise.resolve();
    await Promise.resolve();

    expect(writeBatch).toHaveBeenCalledTimes(1);
    expect(origErrSpy).toHaveBeenCalledWith('initial');
  });

  it('supports allowlist mode without recording error text', async () => {
    const batches: DiagLogEntry[][] = [];
    const writeBatch = vi.fn(async (entries: DiagLogEntry[]) => {
      batches.push(entries);
    });
    const origErr = vi.fn();
    console.error = origErr;

    uninstall = installDiagCapture({
      writeBatch,
      mode: 'allowlist',
      flushMs: 50,
      captureLifecycle: false,
    });

    console.error('/secret/user/path.txt');
    window.dispatchEvent(new ErrorEvent('error', { message: '/secret/file.txt', lineno: 17 }));
    vi.advanceTimersByTime(100);

    const flat = batches.flat();
    expect(flat.some((e) => e.message.includes('/secret/'))).toBe(false);
    expect(flat).toEqual([{ level: 'error', scope: 'ui', message: 'script-error line=17' }]);
  });
});
