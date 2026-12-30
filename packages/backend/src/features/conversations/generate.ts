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
  type CardFormat,
  type ChatMessageStatus,
  type CreatorTestTurnOptions,
  type UserGenerationConfig,
} from '@miniapp/shared';
import type { ChatSessionRow } from '../../infrastructure/repositories/ChatSessionRepository.js';
import { ConversationRepositoryError } from '../../infrastructure/repositories/conversation-errors.js';
import { observeChatFirstToken } from '../../lib/engineering-observability.js';
import type { RequestLogger } from '../../lib/logger.js';
import type { fetchModelCatalogSnapshot } from '../../platform/model-tiers.js';
import {
  countEnabledCustomReplyStyles,
  selectDriveRules,
  selectNarrativePerson,
} from '../engine/index.js';
import type { EnginePlatformInstructions, InstructionSlotModes } from '../engine/types.js';
import { execute, type GenerationStatus, type ResolvedModel } from '../generation/index.js';
import {
  buildGenerationRequest,
  createExecutionHooks,
  failTurn,
  settleExecutedTurn,
} from './turn-execution.js';
import { loadAdvancedTurnPrompt } from '../advanced-chat/prompt-source.js';
import { loadTurnPrompt } from './simple-prompt.js';
import {
  createConversationPreparationTiming,
  type ConversationPreparationTiming,
} from './preparation-timing.js';
import type { ConversationStreamSink } from './sse.js';
import { prepareTurnInputs } from './turn-preparation.js';
import { createTurnScope, type TurnScope } from './turn-scope.js';
import { historyRecords, userPersonas, userSettings } from './turn-repositories.js';

export { withConversationPreparationDeadline } from './turn-preparation.js';
export { normalizePersistedOutcome } from './turn-execution.js';
export { toEngineCharacter } from './simple-prompt.js';

/**
 * 重生成不带入参：轮次由服务端取最后一轮（本轮决策 5）。
 * 只有高级卡能用的两种：content 为空串 = 继续剧情；continueReply = 续写最后一条回复。
 */
export type ConversationTurnMode =
  | { kind: 'send'; content: string }
  | { kind: 'regenerate'; continueReply?: boolean };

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

/** 高级卡只用作者写的内容、历史和会话记忆，不读平台规则与玩家设定。 */
function loadPromptByFormat(
  { cardFormat, observations, observationInput, control }: TurnScope,
  context: Omit<Parameters<typeof loadTurnPrompt>[0], 'registerObservation' | 'signal'>
) {
  const input = {
    ...context,
    signal: control.signal,
    registerObservation: async () => {
      await observations.begin({ ...observationInput, history: [] });
      control.markObservationBegun();
    },
  };
  return cardFormat === 'advanced' ? loadAdvancedTurnPrompt(input) : loadTurnPrompt(input);
}

/** 大世界卡不开放思考：世界书多，想几十秒才出正文，太影响节奏（2026-12-30 用户定）。 */
function resolveThinking(cardFormat: CardFormat, requested: boolean | undefined): boolean {
  // Old clients cannot display reasoning or cancel their legacy first-answer timer.
  return cardFormat !== 'advanced' && (requested ?? false);
}

export async function runConversationTurn(
  input: RunConversationTurnInput
): Promise<ConversationTurnOutcome> {
  const { session, mode, log } = input;
  const userId = session.user_id;
  const turnStartedAt = input.receivedAt ?? Date.now();
  const requestStartedAt =
    input.receivedMonotonicAt ?? performance.now() - (Date.now() - turnStartedAt);
  const preparation =
    input.preparationTiming ?? createConversationPreparationTiming(requestStartedAt);
  preparation.enter('settings');
  // 其余字段（昵称、记忆配置与读取、用户角色设定）只在组 prompt 时用，原样传下去。
  const {
    chargeId,
    model,
    userConfig,
    instructions,
    executionPreparation,
    preparationSignal,
    cardFormat,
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
  if (cardFormat !== 'advanced' && isAdvancedOnly(mode))
    throw new ConversationRepositoryError('regenerate_not_allowed', '这张卡不支持继续剧情和续写');
  const turn = await startTurn(session.id, mode, model.openRouterModelId);
  preparation.enter('context');
  const { driveMode, narrativePerson } = resolveTurnOptions(
    cardFormat,
    instructions.instructions,
    userConfig
  );
  log.biz.info(
    {
      event: 'conversation.instruction_slots.resolved',
      sessionId: session.id,
      turnIndex: turn.turnIndex,
      revision: turn.revision,
      cardFormat,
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
    thinkingEnabled: resolveThinking(cardFormat, input.thinkingEnabled),
    requestStartedAt,
    diagnosticStartedAt: preparation.startedAt,
    turnStartedAt,
    turn,
    model,
    policy,
    chargeId,
    driveMode,
    cardFormat,
  });

  try {
    // 先把原来的文字写进新版本，之后无论在哪一步中断，玩家都不会丢掉已有的内容
    if (turn.continues) await historyRecords().keepReply(turn.historyId, turn.continues);
    // ── 组 prompt ─────────────────────────────────────────────────────────────
    const { prompt, truncatedTurns } = await loadPromptByFormat(scope, {
      session,
      userId,
      turn,
      log,
      userConfig,
      instructions: instructions.instructions,
      ...promptContext,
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
    scope.control.dispose();
  }
}

export interface StartedTurn {
  turnIndex: number;
  historyId: string;
  revision: number;
  userInput: string;
  /** 续写：这一轮已有的回复，新写的都接在它后面 */
  continues?: string;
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

  const current = mode.continueReply ? await readContinuedReply(sessionId) : undefined;
  const started = await historyRecords().startRegeneration({
    sessionId,
    // 读完原文又开了新的一轮时，库里会拒绝，不会把旧文字接到别的轮次上
    turnIndex: current?.turnIndex,
    model,
    staleAfterSeconds: 24 * 60 * 60,
  });
  return {
    turnIndex: started.turnIndex,
    historyId: started.historyId,
    revision: started.revision,
    userInput: started.userContent,
    ...(current ? { continues: current.reply } : {}),
    contextWindowStartTurn: started.contextWindowStartTurn,
    postprocessVersion: started.postprocessVersion,
    slotModes: started.slotModes,
  };
}

const isAdvancedOnly = (mode: ConversationTurnMode) =>
  mode.kind === 'send' ? !mode.content : mode.continueReply === true;

async function readContinuedReply(sessionId: string) {
  const last = await historyRecords().readLastReply(sessionId);
  if (!last?.reply.trim())
    throw new ConversationRepositoryError('regenerate_not_allowed', '最后一条回复是空的，不能续写');
  return last;
}

/**
 * 与 prompt 渲染同一来源、同一解析口径，记录本轮实际注入的剧情模式与叙述人称。
 * 这些只作用于简洁卡；高级卡完全按作者写的来。
 */
function resolveTurnOptions(
  cardFormat: CardFormat,
  instructions: EnginePlatformInstructions,
  userConfig: UserGenerationConfig
): { driveMode: string | null; narrativePerson: string | null } {
  if (cardFormat === 'advanced') return { driveMode: null, narrativePerson: null };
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
