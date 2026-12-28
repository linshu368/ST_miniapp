/**
 * 简洁卡的提示词来源：角色卡 + 历史 + 会话记忆 + 玩家设定 + 平台规则。
 * 高级卡（导入现成角色卡）走 features/advanced-chat/prompt-source.ts，两者由 generate.ts 按卡类型选。
 */
import type { StoryMemoryConfig } from '@miniapp/shared';
import type { ChatSessionRow } from '../../infrastructure/repositories/ChatSessionRepository.js';
import type { CharacterCardRow } from '../../infrastructure/repositories/CharacterCardRepository.js';
import type { CharacterPromptSettingsRow } from '../../infrastructure/repositories/UserPersonaRepository.js';
import type { RequestLogger } from '../../lib/logger.js';
import { buildPrompt, type EngineCharacter } from '../engine/index.js';
import { resolveCardReplyGuide } from '../engine/card-reply-guide.js';
import { renderStoryMemoryBlock } from '../story-memory/text.js';
import {
  applyStoryMemoryWindow,
  awaitStoryMemory,
  type StoryMemoryRead,
  type WindowedTurns,
} from '../story-memory/turn.js';
import type { StartedTurn } from './generate.js';
import { buildEngineHistory, turnsToPromptMessages } from './history.js';
import { characters, historyRecords } from './turn-repositories.js';

export function toEngineCharacter(card: CharacterCardRow): EngineCharacter {
  return {
    name: card.name,
    description: card.description,
    personality: card.personality,
    scenario: card.scenario,
    first_mes: card.first_mes,
    mes_example: card.mes_example,
    system_prompt: card.system_prompt,
    post_history_instructions: card.post_history_instructions,
    reply_guide: card.reply_guide,
  };
}

type PromptInput = Parameters<typeof buildPrompt>[0];

/**
 * 观测登记、上下文读取和角色卡读取并行，三者都落定后再组 prompt。
 * 登记必须先于失败收口完成：快速失败的上下文读取不能和迟到的身份写入竞争。
 */
export async function loadTurnPrompt(input: {
  registerObservation: () => Promise<void>;
  session: ChatSessionRow;
  userId: string;
  turn: StartedTurn;
  signal: AbortSignal;
  userConfig: PromptInput['userConfig'];
  displayName: string;
  instructions: PromptInput['instructions'];
  storyMemoryConfig: StoryMemoryConfig;
  storyMemory: Promise<StoryMemoryRead>;
  characterSettings: CharacterPromptSettingsRow;
  log: RequestLogger;
}) {
  const { session, turn } = input;
  // Context reads can overlap the one atomic admission write. Join both before
  // cleanup so a late admission cannot race a failed context's terminal state.
  const [registration, contextRead, cardRead] = await Promise.allSettled([
    input.registerObservation(),
    historyRecords().getContextBeforeTurn(session.id, turn.turnIndex, turn.contextWindowStartTurn),
    // startTurn has atomically bound the creator card version; never prefetch latest draft.
    characters().requireCard(session.character_id, input.userId, session.id),
  ]);
  // Finish registration before failure cleanup too. A fast context rejection
  // must not race a late identity write or omit the failed request's facts.
  if (registration.status === 'rejected') throw registration.reason;
  if (contextRead.status === 'rejected') throw contextRead.reason;
  if (cardRead.status === 'rejected') throw cardRead.reason;
  const card = cardRead.value;
  const context = contextRead.value;
  input.signal.throwIfAborted();
  // Issued during preparation; by now it has almost always settled. Extra wait is capped.
  const memory = await awaitStoryMemory(input.storyMemory);
  const windowed = applyStoryMemoryWindow({
    sessionId: session.id,
    turns: context.turns,
    currentStart: turn.contextWindowStartTurn,
    userInput: turn.userInput,
    config: input.storyMemoryConfig,
    memory,
    log: input.log,
  });
  const history = buildEngineHistory(
    turnsToPromptMessages(windowed.turns),
    context.openingMessage ?? card.first_mes
  );
  const storyMemory = storyMemoryBlock(session.id, windowed, memory, input);
  const truncatedTurns = windowed.startTurn - 1;
  logCardReplyGuide(input, card);

  const prompt = buildPrompt({
    character: toEngineCharacter(card),
    history,
    storyMemory,
    userSettings: input.characterSettings,
    truncatedTurns,
    userInput: turn.userInput,
    userConfig: input.userConfig,
    slotModes: turn.slotModes,
    persona: { displayName: input.displayName },
    instructions: input.instructions,
  });
  return { prompt, truncatedTurns };
}

/** 只有作者写了回复要求的卡才记：本轮是否注入、多少字（不记正文）。 */
function logCardReplyGuide(
  input: {
    session: ChatSessionRow;
    turn: StartedTurn;
    characterSettings: CharacterPromptSettingsRow;
    log: RequestLogger;
  },
  card: CharacterCardRow
) {
  const guide = resolveCardReplyGuide(card.reply_guide, input.characterSettings.replyGuideOff);
  if (guide.state === 'none') return;
  input.log.biz.info(
    {
      event: 'conversation.card_reply_guide.applied',
      sessionId: input.session.id,
      turnIndex: input.turn.turnIndex,
      cardReplyGuide: guide.state,
      cardReplyGuideCharCount: card.reply_guide?.trim().length ?? 0,
    },
    guide.state === 'on' ? '本轮带上作者回复要求' : '玩家关掉了作者回复要求'
  );
}

/** 渲染注入块，并记一条观测（读取耗时/结果、窗口动作），用于统计空窗率与额外等待。 */
function storyMemoryBlock(
  sessionId: string,
  windowed: WindowedTurns,
  memory: StoryMemoryRead,
  input: { storyMemoryConfig: StoryMemoryConfig; log: RequestLogger }
): string | undefined {
  const injected = input.storyMemoryConfig.enabled && memory.content !== null;
  input.log.biz.info(
    {
      event: 'story_memory.turn',
      sessionId,
      windowStart: windowed.startTurn,
      windowAction: windowed.action,
      injected,
      readOutcome: memory.outcome,
      readMs: memory.readMs,
    },
    injected ? '已注入会话记忆' : '未注入会话记忆'
  );
  return injected && memory.content ? renderStoryMemoryBlock(memory.content) : undefined;
}
