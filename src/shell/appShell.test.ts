import { describe, expect, it } from 'vitest';
import { backNavActive, isDevtoolsKey } from './appShell.svelte';

const key = (k: string, ctrl = false, shift = false) => ({ key: k, ctrlKey: ctrl, shiftKey: shift });

describe('isDevtoolsKey', () => {
  it('Ctrl+Shift+I always', () => {
    expect(isDevtoolsKey(key('I', true, true), false)).toBe(true);
    expect(isDevtoolsKey(key('i', true, true), true)).toBe(true);
    expect(isDevtoolsKey(key('i', true, false), true)).toBe(false);
  });
  it('F12 only when asked', () => {
    expect(isDevtoolsKey(key('F12'), true)).toBe(true);
    expect(isDevtoolsKey(key('F12'), false)).toBe(false);
  });
});

describe('backNavActive', () => {
  it('android (default): only on Android', () => {
    expect(backNavActive(undefined, true, false)).toBe(false);
    expect(backNavActive('android', false, true)).toBe(true);
  });
  it('mobile: on Android or while the screen is narrow', () => {
    expect(backNavActive('mobile', true, false)).toBe(true);
    expect(backNavActive('mobile', false, true)).toBe(true);
    expect(backNavActive('mobile', false, false)).toBe(false);
  });
  it('always: everywhere', () => {
    expect(backNavActive('always', false, false)).toBe(true);
  });
});
