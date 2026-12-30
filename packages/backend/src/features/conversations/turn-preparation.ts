import { randomUUID } from 'node:crypto';
import {
  CREATOR_TEST_MAX_ROUNDS,
  DEFAULT_FIRST_TOKEN_DEADLINE_MS,
  type CreatorTestTurnOptions,
  type UserGenerationConfig,
} from '@miniapp/shared';
import { ConversationRepositoryError } from '../../infrastructure/repositories/conversation-errors.js';
import type { ChatSessionRow } from '../../infrastructure/repositories/ChatSessionRepository.js';
import type { ConversationHistoryRepository } from '../../infrastructure/repositories/ConversationHistoryRepository.js';
import type { MiniappUserSettingsRepository } from '../../infrastructure/repositories/MiniappUserSettingsRepository.js';
import type { UserPersonaRepository } from '../../infrastructure/repositories/UserPersonaRepository.js';
import { untilAborted } from '../../lib/abort.js';
import type { RequestLogger } from '../../lib/logger.js';
import { fetchModelCatalogSnapshot } from '../../platform/model-tiers.js';
import { readCardFormat } from '../advanced-chat/repository.js';
import { fetchPlatformInstructions } from '../engine/index.js';
import { FirstTokenDeadlineError } from '../generation/first-token-fallback.js';
import { prepareGeneration, resolveModelForUser } from '../generation/index.js';
import { fetchStoryMemoryConfig } from '../story-memory/config.js';
import { readStoryMemoryForTurn } from '../story-memory/turn.js';
import {
  applyCreatorTestPreferences,
  creatorTestStoryMemoryConfig,
} from '../creator-test/preferences.js';

const NO_CHARACTER_SETTINGS = { notes: '', personaDescription: '', replyGuideOff: false };

/** Bound read-only preparation even if a dependency fails to honor its own timeout. */
export function withConversationPreparationDeadline<T>(
  work: Promise<T>,
  signal: AbortSignal
): Promise<T> {
  return untilAborted(work, signal);
}

export async function prepareConversationAdmission(
  user: Promise<{ id: string }>,
  readOwnedSession: (userId: string) => Promise<ChatSessionRow>,
  startedAt: number
) {
  let signal = AbortSignal.timeout(DEFAULT_FIRST_TOKEN_DEADLINE_MS);
  const sessionRead = user.then(({ id }) => {
    signal.throwIfAborted();
    return readOwnedSession(id);
  });
  // Ownership depends on identity alone. Handle rejection while the catalog is still pending.
  void sessionRead.catch(() => undefined);
  try {
    const [catalog] = await withConversationPreparationDeadline(
      Promise.all([fetchModelCatalogSnapshot(), user]),
      signal
    );
    const deadlineMs = catalog.catalog.first_token_deadline_ms ?? DEFAULT_FIRST_TOKEN_DEADLINE_MS;
    signal = AbortSignal.timeout(
      Math.max(1, Math.ceil(deadlineMs - (performance.now() - startedAt)))
    );
    const session = await withConversationPreparationDeadline(sessionRead, signal);
    signal.throwIfAborted();
    return { catalog, session, deadlineMs };
  } catch (error) {
    // A late identity must not start a session read after the route has failed.
    signal = AbortSignal.abort(error);
    throw error;
  }
}

/**
 * 开轮之前的只读准备：模型、用户设置、平台规则、记忆配置、角色设定并行读取，同时预热计费准备。
 * 最新记忆单独并行读取、有短截止且永不 reject，不进入下面的等待。
 *
 * 都放在写入之前：这里抛异常时会话还没被动过，不会留下没有回复的孤儿 user 行。
 * 准备期与首字共用路由入口开始的同一份预算，超时直接抛 FirstTokenDeadlineError。
 */
export async function prepareTurnInputs(input: {
  sessionId: string;
  characterId: string;
  userId: string;
  requestStartedAt: number;
  firstTokenDeadlineMs: number | undefined;
  catalogSnapshot: Awaited<ReturnType<typeof fetchModelCatalogSnapshot>> | undefined;
  settings: MiniappUserSettingsRepository;
  /** 用户对这张角色卡的补充设定与主角人设。 */
  personas: UserPersonaRepository;
  history: ConversationHistoryRepository;
  log: RequestLogger;
  guest?: boolean;
  /** 角色卡试聊会话（含发消息时要不要查 8 轮上限）；普通会话不传 */
  creatorTest?: { options: CreatorTestTurnOptions; checkRoundLimit: boolean };
}) {
  const { userId, log, creatorTest } = input;
  // Server protection starts at route entry; only the browser can measure submit-to-display.
  const preparationRemainingMs =
    (input.firstTokenDeadlineMs ?? DEFAULT_FIRST_TOKEN_DEADLINE_MS) -
    (performance.now() - input.requestStartedAt);
  if (preparationRemainingMs <= 0) throw new FirstTokenDeadlineError();
  const preparationSignal = AbortSignal.timeout(Math.ceil(preparationRemainingMs));

  // 独立读取立即并行启动；用户偏好与模型选择复用同一份设置和规则快照。
  const instructionsPromise = fetchPlatformInstructions();
  const chargeId = randomUUID();
  const generationContextPromise = input.settings.getGenerationContext(
    userId,
    instructionsPromise,
    creatorTest ? creatorTestAdjust(creatorTest.options, instructionsPromise, log) : undefined
  );
  const cardFormatPromise = readCardFormat(input.characterId);
  const modelPromise = resolveModelForUser(userId, {
    selectedModelId: generationContextPromise.then(({ config }) => config.selected_model_id),
    catalogSnapshot: input.catalogSnapshot,
    characterId: input.characterId,
    cardFormat: cardFormatPromise,
    guest: input.guest,
    ...(creatorTest ? { creatorTest: { modelId: creatorTest.options.model_id ?? null } } : {}),
  });
  // Read-only generation settings must not sit behind opening the turn and
  // reading its context. The same promise is consumed once by execute.
  const executionPreparation = prepareGeneration({
    model: modelPromise,
    characterId: input.characterId,
    useFallback: true,
    payer: { userId, chargeId, log, signal: preparationSignal },
  });
  void executionPreparation.catch(() => undefined);
  const storyMemory = readStoryMemoryForTurn(input.sessionId);
  const [
    model,
    cardFormat,
    generationContext,
    instructions,
    storyMemoryConfig,
    characterSettings,
    ,
    rounds,
  ] = await withConversationPreparationDeadline(
    Promise.all([
      modelPromise,
      cardFormatPromise,
      generationContextPromise,
      instructionsPromise,
      creatorTest
        ? fetchStoryMemoryConfig().then(creatorTestStoryMemoryConfig)
        : fetchStoryMemoryConfig(),
      // 试聊不带人设和补充设定：作者要的效果应写在卡里，不靠自己的玩家设定。
      // 不吞错：静默丢掉用户设定违背"一直生效"，失败与同批读取一样使本轮失败（开轮前，无孤儿行）。
      creatorTest
        ? Promise.resolve(NO_CHARACTER_SETTINGS)
        : input.personas.readPromptSettings(userId, input.characterId),
      // Ownership is already established. Recover stale writes concurrently
      // with independent reads, but always finish recovery before startTurn.
      input.history.recoverStaleStreaming(input.sessionId),
      creatorTest?.checkRoundLimit
        ? input.history.countGeneratedRounds(input.sessionId, preparationSignal)
        : Promise.resolve(0),
    ]),
    preparationSignal
  );
  if (rounds >= CREATOR_TEST_MAX_ROUNDS) {
    log.biz.info(
      {
        event: 'creator_test.round_limited',
        userId,
        sessionId: input.sessionId,
        rounds,
        limit: CREATOR_TEST_MAX_ROUNDS,
      },
      '试聊满 8 轮，拒绝本轮'
    );
    throw new ConversationRepositoryError('creator_test_round_limit', '试聊已满 8 轮');
  }

  if (instructions.degraded) {
    log.sys.error(
      { event: 'conversation.instructions.degraded', userId, sessionId: input.sessionId },
      'runtime_config 平台规则已降级到内置兜底，输出质量会明显下降'
    );
  }

  return {
    chargeId,
    model,
    cardFormat,
    userConfig: generationContext.config,
    displayName: generationContext.displayName,
    instructions,
    storyMemoryConfig,
    storyMemory,
    characterSettings,
    executionPreparation,
    preparationSignal,
  };
}

/** 试聊那一份「自定义」叠在平时偏好上；不合法的项丢掉按平时，只记个数。 */
function creatorTestAdjust(
  options: CreatorTestTurnOptions,
  instructionsPromise: ReturnType<typeof fetchPlatformInstructions>,
  log: RequestLogger
) {
  return async (config: UserGenerationConfig) => {
    const applied = applyCreatorTestPreferences(
      config,
      options.preferences,
      await instructionsPromise
    );
    if (applied.dropped > 0)
      log.biz.debug(
        { event: 'creator_test.preferences.dropped', dropped: applied.dropped },
        '试聊自定义里有失效的项，已按平时'
      );
    return applied.config;
  };
}
