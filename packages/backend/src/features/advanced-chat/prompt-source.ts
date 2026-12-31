/**
 * 高级卡的提示词来源：按春水的规则拼，不加平台规则、玩家人设和回复偏好。
 * 带多少历史、更早的剧情怎么压缩，用我们自己的会话记忆（用户 2026-12-29 定）：春水让玩家自己调轮数和摘要，
 * 是因为它按长度收费；我们一轮固定价，不给玩家选。
 * 开轮、模型调用、计费、收口与简洁卡共用，见 conversations/generate.ts。
 */
import {
  STORY_MEMORY_MIN_KEEP_TURNS_FLOOR,
  advancedScanDepth,
  assembleAdvancedPrompt,
  resolveAdvancedModelParams,
  type AdvancedTurn,
  type StoryMemoryConfig,
} from '@miniapp/shared';
import type { ChatSessionRow } from '../../infrastructure/repositories/ChatSessionRepository.js';
import type { RequestLogger } from '../../lib/logger.js';
import type { EngineOutput } from '../engine/types.js';
import type { StartedTurn } from '../conversations/generate.js';
import { historyRecords } from '../conversations/turn-repositories.js';
import { countChars, type StoryTurn } from '../story-memory/text.js';
import {
  applyStoryMemoryWindow,
  awaitStoryMemory,
  storyMemoryBlock,
  type StoryMemoryRead,
} from '../story-memory/turn.js';
import { createBoundedRegexRunner } from './regex-runner.js';
import { readAdvancedTurnContent } from './repository.js';

/**
 * 高级卡一条回复常有上万字 HTML，照简洁卡留 15 轮以上，整份提示词会超长，只能丢掉还没整理过的轮次。
 * 所以取允许的最小值：玩家能改最近 10 轮，改过的原文必须还在窗口里，不能再少。
 */
const WINDOW_LIMITS = {
  min_keep_turns: STORY_MEMORY_MIN_KEEP_TURNS_FLOOR,
  min_removable_turns: 3,
};
/** 世界书最多往回扫这么多轮，与 200 条消息的上限对应 */
const MAX_SCAN_TURNS = 100;
/** 中断的回复进历史时的字数上限：它可能是循环输出；续写过的又可能比较长，所以比简洁卡宽 */
const INTERRUPTED_REPLY_MAX_CHARS = 20_000;
/** 整份提示词的字数上限，保证各模型都放得下；历史平时由会话记忆控制在 7 万字内，特别大的卡才会碰到 */
export const ADVANCED_PROMPT_MAX_CHARS = 160_000;

export async function loadAdvancedTurnPrompt(input: {
  registerObservation: () => Promise<void>;
  session: ChatSessionRow;
  userId: string;
  turn: StartedTurn;
  signal: AbortSignal;
  storyMemoryConfig: StoryMemoryConfig;
  storyMemory: Promise<StoryMemoryRead>;
  log: RequestLogger;
}): Promise<{ prompt: EngineOutput; truncatedTurns: number }> {
  const { session, turn } = input;
  // 与简洁来源相同：登记和读取都落定后再往下走，快速失败不能和迟到的登记写入竞争。
  const [registration, read] = await Promise.allSettled([
    input.registerObservation(),
    readTurnInputs(input),
  ]);
  if (registration.status === 'rejected') throw registration.reason;
  if (read.status === 'rejected') throw read.reason;
  input.signal.throwIfAborted();

  const { prompt, mods, settings, worldBook, playerParams, turns } = read.value;
  // 记忆在准备阶段就开始读，到这里基本已经读完；最多再等一小会儿
  const memory = await awaitStoryMemory(input.storyMemory);
  const windowed = applyStoryMemoryWindow({
    sessionId: session.id,
    turns: turns.filter(({ turnIndex }) => turnIndex >= turn.contextWindowStartTurn),
    currentStart: turn.contextWindowStartTurn,
    userInput: turn.userInput,
    config: { ...input.storyMemoryConfig, ...WINDOW_LIMITS },
    memory,
    turnChars: sentChars,
    log: input.log,
  });
  const historyRounds = windowed.turns.length;
  const sampling = resolveAdvancedModelParams(
    settings,
    playerParams,
    ...(mods.model_params ? [mods.model_params] : []),
    prompt.model_params
  );
  const regex = createBoundedRegexRunner();
  const assembled = assembleAdvancedPrompt({
    prompt,
    turns: turns.map(toAdvancedTurn),
    userInput: turn.userInput,
    continues: turn.continues,
    mods,
    chat: settings,
    chatWorldBook: worldBook,
    historyRounds,
    storyMemory: storyMemoryBlock(session.id, windowed, memory, input),
    now: new Date(),
    regex,
    maxChars: ADVANCED_PROMPT_MAX_CHARS,
  });
  const truncatedTurns = windowed.startTurn - 1 + assembled.droppedRounds;
  input.log.biz.info(
    {
      event: 'advanced_chat.prompt.assembled',
      sessionId: session.id,
      turnIndex: turn.turnIndex,
      historyRounds,
      droppedRounds: assembled.droppedRounds,
      worldBookHits: assembled.worldBookHits,
      modCount: read.value.modCount,
      promptChars: assembled.messages.reduce((sum, { content }) => sum + content.length, 0),
      regexInvalid: regex.skipped.invalid,
      regexTimeout: regex.skipped.timeout,
      sampling,
    },
    '高级卡提示词已拼好'
  );
  return {
    prompt: { messages: assembled.messages, sampling, truncatedTurns },
    truncatedTurns,
  };
}

async function readTurnInputs({
  session,
  userId,
  turn,
}: {
  session: ChatSessionRow;
  userId: string;
  turn: StartedTurn;
}) {
  const content = await readAdvancedTurnContent({
    sessionId: session.id,
    userId,
    characterId: session.character_id,
    knownVersionId: session.character_version_id,
  });
  const scanTurns = Math.min(
    MAX_SCAN_TURNS,
    advancedScanDepth([
      ...content.prompt.world_book,
      ...content.mods.world_book,
      ...content.worldBook,
    ])
  );
  const startTurn = Math.max(1, Math.min(turn.contextWindowStartTurn, turn.turnIndex - scanTurns));
  if (startTurn >= turn.turnIndex) return { ...content, turns: [] };
  const { turns } = await historyRecords().getContextBeforeTurn(
    session.id,
    turn.turnIndex,
    startTurn
  );
  return { ...content, turns };
}

/** 历史原样发给模型，HTML 也占长度，所以按整条算，不像简洁卡那样只算正文。 */
const sentChars = (turn: StoryTurn): number =>
  countChars(turn.userInput) + countChars(turn.assistantReply ?? '');

/** 历史带原话，不剥任何内容；只有中断的回复限长，它可能是循环输出。 */
function toAdvancedTurn(turn: StoryTurn): AdvancedTurn {
  const reply = turn.assistantReply ?? '';
  return {
    user: turn.userInput,
    assistant:
      turn.status === 'stream_interrupted' ? reply.slice(0, INTERRUPTED_REPLY_MAX_CHARS) : reply,
  };
}
