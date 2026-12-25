import { describe, expect, it } from 'vitest';
import {
  POLISH_REPEAT_LIMIT,
  registerPolishAttempt,
  type PolishRepeatEntry,
} from './character-editor-polish';

/** 模拟用户连续点击润色：放行就把新的计数记下来，被拦截则保持不变，和 hook 里的用法一致。 */
function clicker(initial?: PolishRepeatEntry) {
  let entry = initial;
  return {
    click(text: string) {
      const result = registerPolishAttempt(entry, text);
      if (!result.blocked) entry = result.entry;
      return result.blocked;
    },
    get entry() {
      return entry;
    },
  };
}

describe('连续润色限制', () => {
  it('内容一直没手动改，连续 3 次放行、第 4 次起拦截', () => {
    const polish = clicker();
    const results = Array.from({ length: POLISH_REPEAT_LIMIT + 2 }, () => polish.click('原文'));
    expect(results).toEqual([false, false, false, true, true]);
  });

  it('被拦截时不增加次数，也不改变基准', () => {
    const polish = clicker({ count: POLISH_REPEAT_LIMIT, known: '原文' });
    expect(polish.click('原文')).toBe(true);
    expect(polish.entry).toEqual({ count: POLISH_REPEAT_LIMIT, known: '原文' });
  });

  it('被拦截后手动改了内容，立刻恢复可用，并重新从 1 开始计数', () => {
    const polish = clicker({ count: POLISH_REPEAT_LIMIT, known: '原文' });
    expect(polish.click('原文！')).toBe(false);
    expect(polish.entry).toEqual({ count: 1, known: '原文！' });
    expect(polish.click('原文！')).toBe(false);
    expect(polish.click('原文！')).toBe(false);
    expect(polish.click('原文！')).toBe(true);
  });

  it('没达到上限时手动改内容也会清零，之后仍可连续润色 3 次', () => {
    const polish = clicker();
    polish.click('原文');
    polish.click('原文');
    const afterEdit = ['改过', '改过', '改过', '改过'].map((text) => polish.click(text));
    expect(afterEdit).toEqual([false, false, false, true]);
  });

  it('采用润色结果后基准同步为结果：次数保留，不会被误判成手动修改', () => {
    const polish = clicker();
    polish.click('原文');
    polish.click('原文');
    // 采用润色结果：和 syncPolishBaseline 一样，只替换 known，保留 count
    const adopted = { ...polish.entry!, known: 'AI 结果' };
    const next = clicker(adopted);
    expect(next.click('AI 结果')).toBe(false);
    expect(next.click('AI 结果')).toBe(true);
  });

  it('没有记录（刷新后或弹窗里手动改过结果）时，第一次一定放行', () => {
    expect(clicker(undefined).click('任意内容')).toBe(false);
  });

  it('把文字改了再改回原样，当前内容与基准一致，仍按未修改计算', () => {
    const polish = clicker({ count: POLISH_REPEAT_LIMIT, known: '原文' });
    expect(polish.click('原文')).toBe(true);
  });
});
