/**
 * backend / features / conversations / generate.ts
 *
 * 一轮生成的编排。发消息与重生成共用它，三处接缝都在这里合拢：
 *   - chat_history 当前 revision → 本文件还原开场白与历史 → engine 的 history + userInput
 *   - getGenerationConfig 同时喂 engine 的 userConfig 与 generation 的模型解析
 *   - generation 的 GenerationResult → finalizeTurn 收口同一条 chat_history
 *     （计费列与 LLM 元数据由 generation/settle.ts 异步补齐，与本文件写的列不重叠）
 *
 * 顺序上有一条硬约束：**SSE 首字节写出之前不能有任何可能失败的判定**。402 与 409 要以
 * HTTP 状态码返回 JSON，响应头一旦发出就只能降级成流内 error 事件，前端处理成本高一截。
 * 所以响应头推迟到 generation 的 onStreamOpen（上游已 2xx）才写。
 *
 * 阶段实现：准备 turn-preparation.ts；计时与取消 turn-control.ts；
 * 请求、hooks、执行后收口与失败收口 turn-execution.ts。
 */

import {
  DEFAULT_FIRST_TOKEN_DEADLINE_MS,
  DEFAULT_FALLBACK_TOKEN_TIMEOUT_MS,
  DEFAULT_FIRST_TOKEN_TIMEOUT_MS,
  DEFAULT_FIRST_TOKEN_TIMEOUT_RATE_TARGET,
  FIRST_TOKEN_FALLBACK_MODEL_ID,
  type ChatMessageStatus,
  type CreatorTestTurnOptions,
  type StoryMemoryConfig,
  type UserGenerationConfig,
} from '@miniapp/shared';
import type { ChatSessionRow } from '../../infrastructure/repositories/ChatSessionRepository.js';
import { ConversationRepositoryError } from '../../infrastructure/repositories/conversation-errors.js';
import type { CharacterCardRow } from '../../infrastructure/repositories/CharacterCardRepository.js';
import type { CharacterPromptSettingsRow } from '../../infrastructure/repositories/UserPersonaRepository.js';
import { observeChatFirstToken } from '../../lib/engineering-observability.js';
import type { RequestLogger } from '../../lib/logger.js';
import type { fetchModelCatalogSnapshot } from '../../platform/model-tiers.js';
import {
  buildPrompt,
  countEnabledCustomReplyStyles,
  selectDriveRules,
  selectNarrativePerson,
  type EngineCharacter,
} from '../engine/index.js';
import type { EnginePlatformInstructions, InstructionSlotModes } from '../engine/types.js';
import { resolveCardReplyGuide } from '../engine/card-reply-guide.js';
import { execute, type GenerationStatus, type ResolvedModel } from '../generation/index.js';
import {
  buildGenerationRequest,
  createExecutionHooks,
  failTurn,
  settleExecutedTurn,
} from './turn-execution.js';
import { buildEngineHistory, turnsToPromptMessages } from './history.js';
import { renderStoryMemoryBlock } from '../story-memory/text.js';
import {
  applyStoryMemoryWindow,
  awaitStoryMemory,
  type StoryMemoryRead,
  type WindowedTurns,
} from '../story-memory/turn.js';
import {
  createConversationPreparationTiming,
  type ConversationPreparationTiming,
} from './preparation-timing.js';
import type { ConversationStreamSink } from './sse.js';
import { prepareTurnInputs } from './turn-preparation.js';
import { createTurnScope } from './turn-scope.js';
import { characters, historyRecords, userPersonas, userSettings } from './turn-repositories.js';

export { withConversationPreparationDeadline } from './turn-preparation.js';
export { normalizePersistedOutcome } from './turn-execution.js';

/** 重生成不带入参：轮次由服务端取最后一轮（本轮决策 5） */
export type ConversationTurnMode = { kind: 'send'; content: string } | { kind: 'regenerate' };

/** 一轮生成的收口状态。streaming 是过程态，收口时不可能停在这里 */
export type SettledMessageStatus = Exclude<ChatMessageStatus, 'streaming'>;

export type ConversationTurnOutcome =
  /** 已经以 SSE 收场，调用方不要再碰 reply */
  | { kind: 'streamed'; status: SettledMessageStatus }
  /** 预检未通过，响应头还没写，调用方返回 402 JSON */
  | { kind: 'insufficient_balance'; creditsRequired: number; creditsAvailable: number }
  /** 调用方把已失效的标准/旗舰直接送进生成出口 */
  | { kind: 'vip_required' }
  /** 上游连不上或非 2xx，响应头还没写，调用方返回 502 JSON */
  | { kind: 'upstream_error'; upstreamStatus: number | null };

export interface RunConversationTurnInput {
  session: ChatSessionRow;
  mode: ConversationTurnMode;
  sink: ConversationStreamSink;
  log: RequestLogger;
  /** Route entry time: ownership/config preparation shares one budget. */
  receivedAt?: number;
  receivedMonotonicAt?: number;
  preparationTiming?: ConversationPreparationTiming;
  firstTokenDeadlineMs?: number;
  catalogSnapshot?: Awaited<ReturnType<typeof fetchModelCatalogSnapshot>>;
  /** Caller correlation, persisted for safe pre-start cancellation matching. */
  requestId?: string;
  thinkingEnabled?: boolean;
  firstTokenMeasurement?: 'client_committed_v4';
  /** Web 游客：模型固定免费 Gemini，见 resolve-model 的 resolveGuestModel */
  guest?: boolean;
  /** 请求里带的试聊参数；只有试聊会话收，普通会话带了拒绝 */
  creatorTest?: CreatorTestTurnOptions;
}

export const CONVERSATION_PREPARATION_TIMEOUT_MS = DEFAULT_FIRST_TOKEN_DEADLINE_MS;

export function toMessageStatus(status: GenerationStatus): SettledMessageStatus {
  switch (status) {
    case 'success':
      return 'complete';
    case 'stream_interrupted':
      return 'interrupted';
    case 'upstream_error':
    case 'insufficient_balance':
      return 'failed';
  }
}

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

type CatalogFirstTokenPolicy = NonNullable<ResolvedModel['firstTokenPolicy']>;
export type FirstTokenPolicy = CatalogFirstTokenPolicy & {
  fallbackModelId: string;
  fallbackTimeoutMs: number;
};

/**
 * 首字策略缺省时补默认值。总时限以解析出的模型为准（目录总上限，或模型自己单独配的
 * first_token_deadline_ms）；路由入口的目录总上限只在模型没带策略时兜底。
 */
export function resolveFirstTokenPolicy(
  catalogPolicy: CatalogFirstTokenPolicy | undefined,
  routeDeadlineMs: number | undefined
): FirstTokenPolicy {
  return {
    fallbackModelId: FIRST_TOKEN_FALLBACK_MODEL_ID,
    timeoutMs: DEFAULT_FIRST_TOKEN_TIMEOUT_MS,
    fallbackTimeoutMs: DEFAULT_FALLBACK_TOKEN_TIMEOUT_MS,
    deadlineMs: DEFAULT_FIRST_TOKEN_DEADLINE_MS,
    timeoutRateTarget: DEFAULT_FIRST_TOKEN_TIMEOUT_RATE_TARGET,
    catalogVersion: 0,
    ...(routeDeadlineMs ? { deadlineMs: routeDeadlineMs } : {}),
    ...catalogPolicy,
  };
}

export async function runConversationTurn(
  input: RunConversationTurnInput
): Promise<ConversationTurnOutcome> {
  const { session, mode, log } = input;
  // Old clients cannot display reasoning or cancel their legacy first-answer timer.
  const thinkingEnabled = input.thinkingEnabled ?? false;
  const userId = session.user_id;
  const turnStartedAt = input.receivedAt ?? Date.now();
  const requestStartedAt =
    input.receivedMonotonicAt ?? performance.now() - (Date.now() - turnStartedAt);
  const preparation =
    input.preparationTiming ?? createConversationPreparationTiming(requestStartedAt);
  preparation.enter('settings');
  // 其余字段（昵称、记忆配置与读取、用户角色设定）只用于组 prompt，原样交给 loadTurnPrompt。
  const {
    chargeId,
    model,
    userConfig,
    instructions,
    executionPreparation,
    preparationSignal,
    ...promptContext
  } = await prepareTurnInputs({
    sessionId: session.id,
    characterId: session.character_id,
    userId,
    requestStartedAt,
    firstTokenDeadlineMs: input.firstTokenDeadlineMs,
    catalogSnapshot: input.catalogSnapshot,
    settings: userSettings(),
    personas: userPersonas(),
    history: historyRecords(),
    log,
    guest: input.guest,
    creatorTest: creatorTestTurn(session, input.creatorTest, mode),
  });

  // ── 落库：一轮一个 chat_history revision ─────────────────────────────────
  // 两个 RPC 都在会话行锁内做「生成中判定 + 陈旧流清理」，session_busy 与
  // regenerate_not_allowed 由它们以 SQLSTATE 抛出，仓库层已翻成业务错误码。
  preparationSignal.throwIfAborted();
  preparation.enter('turn_open', model);
  const turn = await startTurn(session.id, mode, model.openRouterModelId);
  preparation.enter('context');
  const { driveMode, narrativePerson } = resolveTurnOptions(instructions.instructions, userConfig);
  log.biz.info(
    {
      event: 'conversation.instruction_slots.resolved',
      sessionId: session.id,
      turnIndex: turn.turnIndex,
      revision: turn.revision,
      slotModes: turn.slotModes,
      driveMode,
      narrativePerson,
      customReplyStyles: countEnabledCustomReplyStyles(userConfig),
      creatorTest: session.creator_test === true,
    },
    '已使用持久化的平台规则槽位模式'
  );

  const policy = resolveFirstTokenPolicy(model.firstTokenPolicy, input.firstTokenDeadlineMs);
  model.firstTokenPolicy = policy;
  observeChatFirstToken({
    requestedModel: model.modelId,
    stage: 'accepted',
    deadlineMs: policy.deadlineMs,
    triggerMs: policy.timeoutMs,
  });
  const scope = createTurnScope({
    turnInput: input,
    userId,
    thinkingEnabled,
    requestStartedAt,
    diagnosticStartedAt: preparation.startedAt,
    turnStartedAt,
    turn,
    model,
    policy,
    chargeId,
    driveMode,
  });
  const { observations, observationInput, control } = scope;

  try {
    // ── 组 prompt ─────────────────────────────────────────────────────────────
    const { prompt, truncatedTurns } = await loadTurnPrompt({
      registerObservation: async () => {
        await observations.begin({ ...observationInput, history: [] });
        control.markObservationBegun();
      },
      session,
      userId,
      turn,
      signal: control.signal,
      userConfig,
      instructions: instructions.instructions,
      ...promptContext,
      log,
    });

    preparation.enter('dispatch_gate');
    const result = await execute(
      buildGenerationRequest(scope, prompt, executionPreparation),
      createExecutionHooks(scope, prompt, preparation),
      log
    );
    preparation.incomplete();
    return await settleExecutedTurn(scope, result, truncatedTurns);
  } catch (err) {
    preparation.incomplete();
    return await failTurn(scope, err);
  } finally {
    control.dispose();
  }
}

type PromptInput = Parameters<typeof buildPrompt>[0];

/**
 * 观测登记、上下文读取和角色卡读取并行，三者都落定后再组 prompt。
 * 登记必须先于失败收口完成：快速失败的上下文读取不能和迟到的身份写入竞争。
 */
async function loadTurnPrompt(input: {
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

export interface StartedTurn {
  turnIndex: number;
  historyId: string;
  revision: number;
  userInput: string;
  /** 开轮 RPC 返回的当前窗口起点；本轮可能再按正文字数前移，组上下文时直接用，不再回读会话 */
  contextWindowStartTurn: number;
  postprocessVersion: number;
  slotModes: InstructionSlotModes;
}

async function startTurn(
  sessionId: string,
  mode: ConversationTurnMode,
  model: string
): Promise<StartedTurn> {
  if (mode.kind === 'send') {
    const started = await historyRecords().startTurn({
      sessionId,
      userContent: mode.content,
      model,
      // Explicit recovery owns quota cleanup; the legacy RPC guard must not unlock
      // a row that crosses the 120-second horizon between recovery and this RPC.
      staleAfterSeconds: 24 * 60 * 60,
    });
    return {
      turnIndex: started.turnIndex,
      historyId: started.historyId,
      revision: started.revision,
      userInput: started.userContent,
      contextWindowStartTurn: started.contextWindowStartTurn,
      postprocessVersion: started.postprocessVersion,
      slotModes: started.slotModes,
    };
  }

  const started = await historyRecords().startRegeneration({
    sessionId,
    model,
    staleAfterSeconds: 24 * 60 * 60,
  });
  return {
    turnIndex: started.turnIndex,
    historyId: started.historyId,
    revision: started.revision,
    userInput: started.userContent,
    contextWindowStartTurn: started.contextWindowStartTurn,
    postprocessVersion: started.postprocessVersion,
    slotModes: started.slotModes,
  };
}

/** 与 prompt 渲染同一来源、同一解析口径，记录本轮实际注入的剧情模式与叙述人称。 */
function resolveTurnOptions(
  instructions: EnginePlatformInstructions,
  userConfig: UserGenerationConfig
): { driveMode: string | null; narrativePerson: string | null } {
  return {
    driveMode: selectDriveRules(instructions.driveModes, userConfig.pref_drive_mode).modeId,
    narrativePerson: selectNarrativePerson(
      instructions.narrativePersons,
      userConfig.pref_narrative_person
    ).personId,
  };
}

/**
 * 试聊会话用请求带来的试聊参数（老客户端没带就按平时偏好 + 默认畅聊），发消息时查 8 轮上限；
 * 普通会话带了拒绝。
 */
function creatorTestTurn(
  session: ChatSessionRow,
  requested: CreatorTestTurnOptions | undefined,
  mode: ConversationTurnMode
): { options: CreatorTestTurnOptions; checkRoundLimit: boolean } | undefined {
  if (session.creator_test === true)
    return { options: requested ?? {}, checkRoundLimit: mode.kind === 'send' };
  if (requested) throw new ConversationRepositoryError('creator_test_not_allowed', '不是试聊会话');
  return undefined;
}
