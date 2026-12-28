// @vitest-environment jsdom
// 途中まで押した並びを捨てるきっかけ: クリック・ウィンドウの切り替え・キーを押していないときのフォーカスの移動
import { beforeEach, describe, expect, it } from 'vitest';
import { matchesHotkey, resetHotkeySequence } from './hotkeys';

const key = (type: 'keydown' | 'keyup', k: string) => new KeyboardEvent(type, { key: k, code: `Key${k.toUpperCase()}`, bubbles: true });

/** 押して離す。`during` は、押している間に起きること */
function press(k: string, during: () => void = () => {}): boolean {
  const down = key('keydown', k);
  window.dispatchEvent(down);
  const hit = matchesHotkey(down, ['G H']);
  during();
  window.dispatchEvent(key('keyup', k));
  return hit;
}
const focusin = () => document.body.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));

describe('連続のキーの途中を捨てる', () => {
  beforeEach(() => resetHotkeySequence());

  it('何も起きなければ続く。押している間のフォーカスの移動では捨てない', () => {
    press('g', focusin);
    expect(press('h')).toBe(true);
  });

  it.each([
    ['クリック', () => document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }))],
    ['ウィンドウの切り替え', () => window.dispatchEvent(new Event('blur'))],
    ['フォーカスの移動', focusin],
  ])('%sで捨てる', (_name, happen) => {
    press('g');
    happen();
    expect(press('h')).toBe(false);
  });
});
