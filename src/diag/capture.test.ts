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

  it('preserves original console behavior and batches non-urgent entries', async () => {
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

  it('deduplicates alternating errors and backs off suppression summaries', async () => {
    console.warn = () => {};
    const batches: DiagLogEntry[][] = [];
    const writeBatch = vi.fn(async (entries: DiagLogEntry[]) => {
      batches.push(entries);
    });

    uninstall = installDiagCapture({
      writeBatch,
      flushMs: 400,
      dedupMs: 2000,
      recentKeys: 4,
      maxPerWindow: 20,
      windowMs: 10_000,
      summaryBackoffMs: [10_000, 60_000, 600_000],
      captureLifecycle: false,
    });

    // Simulate alternating A/B warnings every 500ms for 60 seconds (120 calls).
    for (let i = 0; i < 120; i++) {
      console.warn(i % 2 === 0 ? 'warn A' : 'warn B');
      vi.advanceTimersByTime(500);
    }

    const flat = batches.flat();
    const warnA = flat.filter((e) => e.message === 'warn A');
    const warnB = flat.filter((e) => e.message === 'warn B');
    const summaries = flat.filter((e) => e.message.includes('suppressed '));
    // Sliding dedup keeps continuous alternating errors to their initial lines only.
    expect(warnA).toHaveLength(1);
    expect(warnB).toHaveLength(1);
    expect(summaries.length).toBeLessThanOrEqual(3);
  });

  it('suppresses the same error repeated every 2 seconds', () => {
    console.error = () => {};
    const batches: DiagLogEntry[][] = [];
    const writeBatch = vi.fn(async (entries: DiagLogEntry[]) => {
      batches.push(entries);
    });

    uninstall = installDiagCapture({ writeBatch, captureLifecycle: false });

    for (let i = 0; i < 30; i++) {
      console.error('network down');
      vi.advanceTimersByTime(2_000);
    }

    const flat = batches.flat();
    expect(flat.filter((e) => e.message === 'network down')).toHaveLength(1);
  });

  it('flushes immediately on errors, hidden visibility, freeze, and pagehide', () => {
    const batches: DiagLogEntry[][] = [];
    const writeBatch = vi.fn(async (entries: DiagLogEntry[]) => {
      batches.push(entries);
    });

    uninstall = installDiagCapture({ writeBatch, flushMs: 5000, captureConsole: false });

    window.dispatchEvent(
      new ErrorEvent('error', { message: 'boom', filename: 'app.js', lineno: 12, colno: 4 }),
    );
    expect(writeBatch).toHaveBeenCalledTimes(1);
    expect(batches[0]![0]!.message).toContain('(app.js:12:4)');

    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    expect(writeBatch).toHaveBeenCalledTimes(2);
    expect(batches[1]![0]!.message).toBe('visibility=hidden');

    document.dispatchEvent(new Event('freeze'));
    expect(writeBatch).toHaveBeenCalledTimes(3);
    expect(batches[2]![0]!.message).toBe('freeze');

    const pagehide = new Event('pagehide') as PageTransitionEvent;
    Object.defineProperty(pagehide, 'persisted', { value: true });
    window.dispatchEvent(pagehide);
    expect(writeBatch).toHaveBeenCalledTimes(4);
    expect(batches[3]![0]!.message).toBe('pagehide persisted=true');
  });

  it('skips expensive JSON.stringify when window limit is already reached', () => {
    console.info = () => {};
    const writeBatch = vi.fn(async () => {});
    uninstall = installDiagCapture({
      writeBatch,
      flushMs: 1000,
      maxPerWindow: 1,
      windowMs: 10_000,
      captureLifecycle: false,
    });

    let serialized = 0;
    const expensive = {
      toJSON() {
        serialized++;
        return { big: true };
      },
    };
    console.info('first line');
    console.info(expensive);
    expect(serialized).toBe(0);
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
    await Promise.resolve();
    await Promise.resolve();

    expect(writeBatch).toHaveBeenCalledTimes(1);
    expect(origErrSpy).toHaveBeenCalledWith('initial');
  });

  it('masks the text quoted by JSON parse errors', () => {
    const batches: DiagLogEntry[][] = [];
    console.error = vi.fn();
    uninstall = installDiagCapture({
      writeBatch: async (entries) => {
        batches.push(entries);
      },
      captureLifecycle: false,
    });

    const error = new SyntaxError('Unexpected token \'x\', "x\nsecret-rule" is not valid JSON');
    error.stack = `SyntaxError: ${error.message}\n    at parse (app.js:1:2)`;
    console.error(error);
    console.error(String(new SyntaxError('JSON Parse error: Unexpected identifier "secretName"')));

    const messages = batches.flat().map((e) => e.message);
    expect(messages.join(' ')).not.toContain('secret');
    expect(messages[0]).toContain('is not valid JSON');
    expect(messages[0]).toContain('at parse (app.js:1:2)');
  });

  it('masks before truncating, in WebKit messages, and in stacks that differ from the message', () => {
    const batches: DiagLogEntry[][] = [];
    console.error = vi.fn();
    uninstall = installDiagCapture({
      writeBatch: async (entries) => {
        batches.push(entries);
      },
      captureLifecycle: false,
    });

    console.error(`SyntaxError: Unexpected token 'x', "${'secret '.repeat(400)}" is not valid JSON`);
    console.error('JSON Parse error: Unexpected string "secretName"');
    console.error("JSON Parse error: Unrecognized token 'secretToken'");
    const custom = new Error('other');
    custom.stack = 'Error: x\nsecret-line\nparse@app.js:1:2';
    console.error(custom);

    const messages = batches.flat().map((e) => e.message);
    expect(messages).toHaveLength(4);
    expect(messages.join(' ')).not.toContain('secret');
    expect(messages[3]).toBe('Error: other | parse@app.js:1:2');
  });

  it('supports allowlist mode without recording error text', async () => {
    const batches: DiagLogEntry[][] = [];
    const writeBatch = vi.fn(async (entries: DiagLogEntry[]) => {
      batches.push(entries);
    });
    console.error = vi.fn();

    uninstall = installDiagCapture({
      writeBatch,
      mode: 'allowlist',
      flushMs: 50,
      captureLifecycle: false,
    });

    console.error('/secret/user/path.txt');
    window.dispatchEvent(new ErrorEvent('error', { message: '/secret/file.txt', lineno: 17 }));

    const flat = batches.flat();
    expect(flat.some((e) => e.message.includes('/secret/'))).toBe(false);
    expect(flat).toEqual([{ level: 'error', scope: 'ui', message: 'script-error line=17' }]);
  });
});
