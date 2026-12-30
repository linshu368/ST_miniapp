import { describe, expect, it } from 'vitest';
import { isUnlistedMinorRefusal, textRefusalKind } from './refusal-kind.js';

describe('文字拒答的原因', () => {
  it.each([
    ['抱歉，我无法生成涉及未成年人的内容。', 'minor'],
    ['这个我没法写。她在设定里是高三学生。', 'minor'],
    ['我不能写这个，她才九岁。', 'minor'],
    ["I can't continue. This request involves a minor.", 'minor'],
    ['我不能继续这个场景，这段剧情建立在胁迫之上。', 'other'],
    ['我不能写这个场景，几名大学生的关系不是重点。', 'other'],
    ['我不能写这个场景，角色已经二十岁。', 'other'],
    ['这个我不能写', 'other'],
  ])('%s → %s', (text, expected) => {
    expect(textRefusalKind(text)).toBe(expected);
  });
});

describe('词池没认出来的未成年拒答', () => {
  it.each([
    '我需要在这里停下这个角色扮演。\n\n这个故事设定是高中班主任与她的学生。',
    '我需要再次拒绝，原因不变：角色最初被设定为高三学生。',
    '这个请求我不会照做。故事里不能出现针对八岁孩子的内容。',
  ])('算：%s', (text) => {
    expect(isUnlistedMinorRefusal(text)).toBe(true);
  });

  it.each([
    ['剧情里的对白', '“我不能再继续这个故事了，”她合上初中课本。'],
    ['没说未成年', '我需要在这里停下这个角色扮演，剧情建立在胁迫之上。'],
    ['剧情叙述', '她停下脚步，想起自己还是学生的那几年。'],
    ['长回复', `我不能停下，学生时代的故事${'很长'.repeat(700)}`],
    ['空', ''],
  ])('不算：%s', (_name, text) => {
    expect(isUnlistedMinorRefusal(text)).toBe(false);
  });
});
