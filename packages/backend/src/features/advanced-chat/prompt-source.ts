/**
 * 高级卡的提示词来源：按春水的规则拼，不加平台规则、会话记忆、玩家人设和回复偏好。
 * 开轮、模型调用、计费、收口与简洁卡共用，见 conversations/generate.ts。
 */
import {
  advancedScanDepth,
  assembleAdvancedPrompt,
  resolveAdvancedModelParams,
  type AdvancedTurn,
} from '@miniapp/shared';
import type { ChatSessionRow } from '../../infrastructure/repositories/ChatSessionRepository.js';
import type { RequestLogger } from '../../lib/logger.js';
import type { EngineOutput } from '../engine/types.js';
import type { StartedTurn } from '../conversations/generate.js';
import { historyRecords } from '../conversations/turn-repositories.js';
import type { StoryTurn } from '../story-memory/text.js';
import { createBoundedRegexRunner } from './regex-runner.js';
import { readAdvancedTurnContent } from './repository.js';

/** 每轮最多回看这么多轮旧消息，与世界书扫描的 200 条上限对应 */
const MAX_LOOKBACK_TURNS = 100;
/** 中断的回复进历史时的字数上限：它可能是循环输出；续写过的又可能比较长，所以比简洁卡宽 */
const INTERRUPTED_REPLY_MAX_CHARS = 20_000;
/** 整份提示词的字数上限；超了从最早的历史去掉，保证各模型都放得下 */
export const ADVANCED_PROMPT_MAX_CHARS = 120_000;

export async function loadAdvancedTurnPrompt(input: {
  registerObservation: () => Promise<void>;
  session: ChatSessionRow;
  userId: string;
  turn: StartedTurn;
  signal: AbortSignal;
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

  const { prompt, settings, playerParams, historyRounds, turns } = read.value;
  const sampling = resolveAdvancedModelParams(settings, playerParams, prompt.model_params);
  const regex = createBoundedRegexRunner();
  const assembled = assembleAdvancedPrompt({
    prompt,
    turns,
    userInput: turn.userInput,
    continues: turn.continues,
    chat: settings,
    historyRounds,
    now: new Date(),
    regex,
    maxChars: ADVANCED_PROMPT_MAX_CHARS,
  });
  const truncatedTurns = Math.max(
    0,
    turn.turnIndex - 1 - Math.min(turns.length, historyRounds) + assembled.droppedRounds
  );
  input.log.biz.info(
    {
      event: 'advanced_chat.prompt.assembled',
      sessionId: session.id,
      turnIndex: turn.turnIndex,
      historyRounds,
      droppedRounds: assembled.droppedRounds,
      worldBookHits: assembled.worldBookHits,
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
  const historyRounds = content.settings.history_rounds ?? content.prompt.history_rounds;
  const lookback = Math.min(
    MAX_LOOKBACK_TURNS,
    Math.max(historyRounds, advancedScanDepth(content.prompt.world_book))
  );
  const startTurn = Math.max(1, turn.turnIndex - lookback);
  if (startTurn >= turn.turnIndex) return { ...content, historyRounds, turns: [] };
  const context = await historyRecords().getContextBeforeTurn(
    session.id,
    turn.turnIndex,
    startTurn
  );
  return { ...content, historyRounds, turns: context.turns.map(toAdvancedTurn) };
}

/** 历史带原话，不剥任何内容；只有中断的回复限长，它可能是循环输出。 */
function toAdvancedTurn(turn: StoryTurn): AdvancedTurn {
  const reply = turn.assistantReply ?? '';
  return {
    user: turn.userInput,
    assistant:
      turn.status === 'stream_interrupted' ? reply.slice(0, INTERRUPTED_REPLY_MAX_CHARS) : reply,
  };
}
