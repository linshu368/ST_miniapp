import {
  advancedRuleSteps,
  runAdvancedRules,
  type AdvancedRuleSubject,
  type AdvancedTextRule,
} from '@miniapp/shared';
import type { StoryTurn } from '../story-memory/text.js';
import { createBoundedRegexRunner } from './regex-runner.js';

/** 一次后台整理最多花在作者正则上的时间；用完后剩下的轮次按原文整理 */
const REGEX_JOB_BUDGET_MS = 1_000;
const HIDDEN = /<(style|script|head|svg|template)\b[\s\S]*?<\/\1\s*>|<!--[\s\S]*?-->/gi;
const LINE_END =
  /<br\b[^<>]*>|<\/(?:p|div|li|tr|h[1-6]|summary|section|article|header|footer)\s*>/gi;
const TAG = /<\/?[a-z\u4e00-\u9fff][^<>]*>/gi;
/** 简洁卡的选项、状态栏标记；作者的正文里碰巧有同样的写法时，换成全角括号，免得后面整段被当成附加内容丢掉 */
const PANEL_MARK = /\[(\s*\/?\s*(?:choices?|status|memory)\s*)\]/gi;
const ENTITIES: Record<string, string> = {
  nbsp: ' ',
  lt: '<',
  gt: '>',
  quot: '"',
  amp: '&',
  ldquo: '“',
  rdquo: '”',
  hellip: '…',
  mdash: '—',
};

/** 只留玩家看得见的字：高级卡的回复常是整块 HTML，样式和标签送去整理既费钱又干扰。 */
export function visibleStoryText(reply: string): string {
  return reply
    .replace(HIDDEN, '')
    .replace(LINE_END, '\n')
    .replace(TAG, ' ')
    .replace(PANEL_MARK, '【$1】')
    .replace(/&([a-z]+);/g, (entity, name: string) => ENTITIES[name] ?? entity)
    .replace(/[^\S\n]+/g, ' ')
    .replace(/ ?\n[\s\n]*/g, '\n')
    .trim();
}

/** 整理记忆时用的轮次：先套作者「改写存储」和「发给模型」的规则，和正文模型看到的一致，再去掉标签。 */
export function advancedStoryTurns(rules: AdvancedTextRule[]): (turn: StoryTurn) => StoryTurn {
  const regex = createBoundedRegexRunner(REGEX_JOB_BUDGET_MS);
  const seen = (text: string, subject: AdvancedRuleSubject) =>
    runAdvancedRules(
      runAdvancedRules(text, advancedRuleSteps(rules, subject, 'persist'), regex),
      advancedRuleSteps(rules, subject, 'prompt'),
      regex
    );
  return (turn) => ({
    ...turn,
    userInput: seen(turn.userInput, 'user'),
    assistantReply:
      turn.assistantReply === null ? null : visibleStoryText(seen(turn.assistantReply, 'ai')),
  });
}
