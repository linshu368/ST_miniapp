import { applyAdvancedMacros } from './macros';
import type { AdvancedRegexRunner } from './regex-runner';
import { advancedRuleSteps, runAdvancedRules, type AdvancedRuleSubject } from './text-rules';
import {
  ADVANCED_INSERT_POSITION,
  matchAdvancedWorldBook,
  type AdvancedScanMessage,
} from './world-book';
import type { AdvancedCardContent } from '../api/advanced-cards';

/** 版本里存的提示词快照：草稿的 prompt 外加作品名。 */
export type AdvancedPromptSnapshot = AdvancedCardContent['prompt'] & { title: string };

export interface AdvancedTurn {
  user: string;
  assistant: string;
}
export interface AdvancedAssembleInput {
  prompt: AdvancedPromptSnapshot;
  /** 按时间先后；可以比 historyRounds 多，多出来的只给世界书扫描用 */
  turns: AdvancedTurn[];
  userInput: string;
  /** 带几轮原话给模型 */
  historyRounds: number;
  now: Date;
  regex: AdvancedRegexRunner;
  random?: () => number;
  /** 总字数上限；超了从最早的历史开始去掉，不动系统段和本轮输入 */
  maxChars?: number;
}
export interface AdvancedPromptMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}
export interface AdvancedAssembled {
  messages: AdvancedPromptMessage[];
  worldBookHits: number;
  /** 因总长超限去掉的轮数 */
  droppedRounds: number;
}

/**
 * 春水每一轮发给模型的内容（报告第 1 节，两个模型实测一致）：
 *   系统段：破甲词 → 人设与规则 → 输出格式 → 系统位世界书
 *   历史：最近几轮原话，不带当时的前后置词
 *   本轮：前置词 → 前置位世界书 → 玩家输入 → 后置词 → 后置位世界书，合成一整条
 */
export function assembleAdvancedPrompt(input: AdvancedAssembleInput): AdvancedAssembled {
  const { prompt, regex } = input;
  const macro = { title: prompt.title, now: input.now };
  const expand = (text: string) => applyAdvancedMacros(text, macro);
  const runner = (surface: 'persist' | 'prompt') => {
    const steps = (subject: AdvancedRuleSubject) =>
      advancedRuleSteps(prompt.text_rules, subject, surface);
    const bySubject = { user: steps('user'), ai: steps('ai'), system: steps('system') };
    return (text: string, subject: AdvancedRuleSubject) =>
      runAdvancedRules(text, bySubject[subject], regex);
  };
  const persist = runner('persist');
  const rules = runner('prompt');
  const turns = input.turns.map(({ user, assistant }) => ({
    user: persist(user, 'user'),
    assistant: persist(assistant, 'ai'),
  }));
  const userInput = persist(input.userInput, 'user');

  const system = [
    prompt.jailbreak_enabled ? expand(prompt.jailbreak_prompt) : '',
    expand(prompt.system_prompt),
    expand(prompt.output_format),
  ];
  const before = expand(prompt.pre_prompt);
  const hits = matchAdvancedWorldBook(prompt.world_book, {
    messages: [...toMessages(turns), { role: 'user', content: userInput }],
    systemText: system.join('\n'),
    beforeText: before,
    regex,
    random: input.random ?? Math.random,
  });
  const at = (position: number) =>
    hits
      .filter(({ insertionPositions }) =>
        (insertionPositions.length
          ? insertionPositions
          : [ADVANCED_INSERT_POSITION.system]
        ).includes(position)
      )
      .map(({ content }) => applyAdvancedMacros(content, macro, 'world_book'));

  const systemMessage = rules(
    joinParts([...system, ...at(ADVANCED_INSERT_POSITION.system)]),
    'system'
  );
  const userMessage = joinParts([
    before,
    ...at(ADVANCED_INSERT_POSITION.before),
    rules(userInput, 'user'),
    expand(prompt.post_prompt),
    ...at(ADVANCED_INSERT_POSITION.after),
  ]);
  const recent = input.historyRounds > 0 ? turns.slice(-input.historyRounds) : [];
  const history = recent.map((turn) =>
    toMessages([turn]).map(({ role, content }) => ({
      role,
      content: rules(content, role === 'user' ? 'user' : 'ai'),
    }))
  );
  const droppedRounds = fitRounds(
    history,
    (input.maxChars ?? Infinity) - systemMessage.length - userMessage.length
  );
  return {
    messages: [
      ...(systemMessage ? [{ role: 'system' as const, content: systemMessage }] : []),
      ...history.slice(droppedRounds).flat(),
      { role: 'user', content: userMessage },
    ],
    worldBookHits: hits.length,
    droppedRounds,
  };
}

const joinParts = (parts: string[]) => parts.filter(Boolean).join('\n');

function toMessages(turns: AdvancedTurn[]): AdvancedScanMessage[] {
  return turns.flatMap(({ user, assistant }) => [
    ...(user.trim() ? [{ role: 'user' as const, content: user }] : []),
    ...(assistant.trim() ? [{ role: 'assistant' as const, content: assistant }] : []),
  ]);
}

function fitRounds(rounds: AdvancedScanMessage[][], budget: number): number {
  const sizes = rounds.map((round) => round.reduce((sum, { content }) => sum + content.length, 0));
  let total = sizes.reduce((sum, size) => sum + size, 0);
  let dropped = 0;
  while (dropped < sizes.length && total > budget) total -= sizes[dropped++]!;
  return dropped;
}
