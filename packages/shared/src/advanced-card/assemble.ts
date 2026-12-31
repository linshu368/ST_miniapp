import { applyAdvancedMacros } from './macros';
import type { CardModPromptLayer } from './card-mods';
import type { AdvancedRegexRunner } from './regex-runner';
import { advancedRuleSteps, runAdvancedRules, type AdvancedRuleSubject } from './text-rules';
import {
  ADVANCED_INSERT_POSITION,
  matchAdvancedWorldBook,
  type AdvancedScanMessage,
} from './world-book';
import type { AdvancedCardContent, AdvancedWorldBookEntry } from '../api/advanced-cards';
import type { AdvancedChatSettings } from '../api/advanced-chat';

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
  /** 空串 = 继续剧情，玩家没说话 */
  userInput: string;
  /** 续写：这一轮已经写出来的回复，让模型接着写 */
  continues?: string;
  /** 启用的 MOD；同名内容排在卡的后面、本对话的前面（实测顺序） */
  mods?: Omit<CardModPromptLayer, 'model_params'>;
  /** 玩家给这段对话单独加的提示词，接在卡和 MOD 的同名内容后面（实测顺序） */
  chat?: Pick<AdvancedChatSettings, 'system_prompt' | 'pre_prompt' | 'post_prompt'>;
  /** 玩家给这段对话单独加的世界书：和卡的一起按优先级排，数字相同时排在最后（实测） */
  chatWorldBook?: AdvancedWorldBookEntry[];
  /** 带几轮原话给模型 */
  historyRounds: number;
  /** 更早剧情的摘要；放在提示词之后、世界书之前（春水自动摘要的位置，实测） */
  storyMemory?: string;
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
 *   系统段：破甲词 → 人设与规则 → 输出格式 → MOD → 本对话 → 更早剧情的摘要 → 系统位世界书
 *   历史：最近几轮原话，不带当时的前后置词
 *   本轮：前置词 → 前置位世界书 → 玩家输入 → 后置词 → 后置位世界书，合成一整条
 *   继续剧情：玩家输入换成一段让对方接着写的话；这一轮成了历史后只剩回复，没有玩家消息
 * 续写：在后面再接上已写的回复和一条不带前后置词的续写要求。
 */
export function assembleAdvancedPrompt(input: AdvancedAssembleInput): AdvancedAssembled {
  const { prompt, regex, mods } = input;
  const macro = { title: prompt.title, now: input.now };
  const expand = (text: string) => applyAdvancedMacros(text, macro);
  const textRules = [...prompt.text_rules, ...(mods?.text_rules ?? [])];
  const runner = (surface: 'persist' | 'prompt') => {
    const steps = (subject: AdvancedRuleSubject) => advancedRuleSteps(textRules, subject, surface);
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
  const worldBook = [
    ...prompt.world_book,
    ...(mods?.world_book ?? []),
    ...(input.chatWorldBook ?? []),
  ];
  // 世界书只扫卡自己的提示词：玩家给本对话加的不算，续写时也不扫正在续写的那条回复（都是实测）
  const hits = matchAdvancedWorldBook(worldBook, {
    messages: toMessages([...turns, { user: userInput, assistant: '' }]),
    systemText: joinParts(system),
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
    joinParts([
      ...system,
      ...(mods?.system_prompt ?? []).map(expand),
      expand(input.chat?.system_prompt ?? ''),
      input.storyMemory ?? '',
      ...at(ADVANCED_INSERT_POSITION.system),
    ]),
    'system'
  );
  const userMessage = joinParts([
    before,
    ...(mods?.pre_prompt ?? []).map(expand),
    expand(input.chat?.pre_prompt ?? ''),
    ...at(ADVANCED_INSERT_POSITION.before),
    // 继续剧情：玩家那句的位置放一段让对方接着写的话，有没有前后置词都放（春水实测如此）
    rules(userInput, 'user') || CONTINUE_STORY,
    expand(prompt.post_prompt),
    ...(mods?.post_prompt ?? []).map(expand),
    expand(input.chat?.post_prompt ?? ''),
    ...at(ADVANCED_INSERT_POSITION.after),
  ]);
  const current: AdvancedPromptMessage[] = [{ role: 'user', content: userMessage }];
  if (input.continues)
    current.push(
      { role: 'assistant', content: rules(persist(input.continues, 'ai'), 'ai') },
      { role: 'user', content: CONTINUE_REPLY }
    );
  const recent = input.historyRounds > 0 ? turns.slice(-input.historyRounds) : [];
  const history = recent.map((turn) =>
    toMessages([turn]).map(({ role, content }) => ({
      role,
      content: rules(content, role === 'user' ? 'user' : 'ai'),
    }))
  );
  const droppedRounds = fitRounds(
    history,
    (input.maxChars ?? Infinity) - systemMessage.length - totalChars(current)
  );
  return {
    messages: [
      ...(systemMessage ? [{ role: 'system' as const, content: systemMessage }] : []),
      ...history.slice(droppedRounds).flat(),
      ...current,
    ],
    worldBookHits: hits.length,
    droppedRounds,
  };
}

const CONTINUE_STORY =
  '（玩家这一轮没有输入。请接着当前剧情往下写一轮，和收到一条新消息时一样按设定回复；不要重复已经写过的内容，也不要提到这条说明。）';
const CONTINUE_REPLY =
  '请从你上一条回复停下的地方直接接着写。只写新增的内容，不要重复已经写过的文字，也不要解释。';

const joinParts = (parts: string[]) => parts.filter(Boolean).join('\n');

function toMessages(turns: AdvancedTurn[]): AdvancedScanMessage[] {
  return turns.flatMap(({ user, assistant }) => [
    ...(user.trim() ? [{ role: 'user' as const, content: user }] : []),
    ...(assistant.trim() ? [{ role: 'assistant' as const, content: assistant }] : []),
  ]);
}

const totalChars = (messages: { content: string }[]) =>
  messages.reduce((sum, { content }) => sum + content.length, 0);

function fitRounds(rounds: AdvancedScanMessage[][], budget: number): number {
  const sizes = rounds.map(totalChars);
  let total = sizes.reduce((sum, size) => sum + size, 0);
  let dropped = 0;
  while (dropped < sizes.length && total > budget) total -= sizes[dropped++]!;
  return dropped;
}
