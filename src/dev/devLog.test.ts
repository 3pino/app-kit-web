// @vitest-environment jsdom
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { startDevLog, type DevLogs } from './devLog';

const read = () => (window as unknown as { __3PINO_DEV_LOGS__: () => DevLogs }).__3PINO_DEV_LOGS__();
const texts = () => read().entries.map((entry) => `${entry.level} ${entry.text}`);

const warn = console.warn;
const error = console.error;
const shown = vi.fn();

beforeAll(() => {
  console.warn = shown;
  console.error = shown;
  startDevLog();
  startDevLog();
});

afterAll(() => {
  console.warn = warn;
  console.error = error;
});

describe('logs for the developer CLI', () => {
  it('keeps warnings and errors once, and still shows them', () => {
    console.warn('low', { count: 1 });
    console.error('failed:', new Error('boom'));
    expect(texts()[0]).toBe('warn low {"count":1}');
    expect(texts()[1]).toMatch(/^error failed: Error: boom\n/);
    expect(texts()).toHaveLength(2);
    expect(shown).toHaveBeenCalledTimes(2);
  });

  it('keeps errors nothing caught, but not the parse which `eval` tries first', () => {
    const before = texts().length;
    const parse = new SyntaxError("Unexpected keyword 'return'");
    window.dispatchEvent(new ErrorEvent('error', { error: parse, filename: 'tauri://localhost' }));
    window.dispatchEvent(new ErrorEvent('error', { message: 'broken', filename: 'tauri://localhost/assets/a.js' }));
    expect(texts().slice(before)).toEqual(['error uncaught: broken']);
  });

  it('redacts secrets, cuts long lines and counts what it drops', () => {
    console.warn('Bearer abcdefghijklmnopqrstuvwxyz');
    expect(texts().at(-1)).not.toContain('abcdefghijklmnop');
    console.warn('x'.repeat(3000));
    expect(read().entries.at(-1)!.text).toHaveLength(2001);
    for (let i = 0; i < 205; i++) console.warn(i);
    expect(read().entries).toHaveLength(200);
    expect(read().dropped).toBeGreaterThanOrEqual(5);
    expect(read().entries.at(-1)!.text).toBe('204');
  });
});
