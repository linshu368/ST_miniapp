import { describe, expect, it } from 'vitest';
import type { AdvancedTextRule } from '@miniapp/shared';
import { renderTurnsForCompression } from '../story-memory/text.js';
import { advancedStoryTurns, visibleStoryText } from './story-text.js';

const rule = (over: Partial<AdvancedTextRule>): AdvancedTextRule => ({
  id: 'r',
  name: '',
  enabled: true,
  kind: 'replace',
  target: ['ai'],
  layer: 'prompt',
  pattern: '',
  replacement: '',
  dialect: 'js',
  flags: 'g',
  first_only: false,
  ...over,
});

describe('整理记忆时看到的正文', () => {
  it('只留看得见的字，样式、脚本、注释和标签都去掉', () => {
    const reply =
      '<!-- 备注 --><style>.a{color:red}</style><div class="a"><p>他走进灯塔。</p><p>&ldquo;坐&amp;等&rdquo;&copy;</p></div><script>go()</script><旁白>风很大</旁白>';
    expect(visibleStoryText(reply)).toBe('他走进灯塔。\n“坐&等”&copy;\n风很大');
    expect(visibleStoryText('3 < 5，a<b')).toBe('3 < 5，a<b');
  });

  it('先套作者的规则；正文里的 [status] 不会让后半段被丢掉', () => {
    const toMaterial = advancedStoryTurns([
      rule({ layer: 'persist', pattern: '【心声】.*', replacement: '' }),
      rule({ layer: 'prompt', pattern: '灯塔', replacement: '塔' }),
      rule({ layer: 'display', pattern: '塔', replacement: '不该出现' }),
    ]);
    const turn = toMaterial({
      turnIndex: 3,
      userInput: '去灯塔',
      assistantReply: '[status]\n到了灯塔【心声】糟了',
    });
    expect(renderTurnsForCompression([turn], '玩家')).toBe(
      '[T3]\n【玩家的输入】\n去灯塔\n【故事正文】\n【status】\n到了塔'
    );
    expect(
      toMaterial({ turnIndex: 4, userInput: '', assistantReply: null }).assistantReply
    ).toBeNull();
  });
});
