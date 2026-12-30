import { ADVANCED_CHAT_TURN_LIMIT_MS, type CardFormat } from '@miniapp/shared';
import { observeChatFirstToken } from '../../lib/engineering-observability.js';
import type { RequestLogger } from '../../lib/logger.js';
import type { ConversationHistoryRepository } from '../../infrastructure/repositories/ConversationHistoryRepository.js';
import type { GenerationObservationRepository } from '../../infrastructure/repositories/GenerationObservationRepository.js';
import { FirstTokenDeadlineError } from '../generation/first-token-fallback.js';
import { GenerationAbortReason } from '../generation/failure-diagnostics.js';
import { beginActiveDelivery, endActiveDelivery } from './active-delivery.js';

/**
 * 一轮生成的中止与首字状态。
 *
 * 首字截止计时器、110 秒总超时、每秒取消轮询、首字超时记录和观测登记状态原本散落在
 * runConversationTurn 的闭包里；收进一个对象后，delta 发送、execute hooks 和失败收口
 * 共用同一份状态，避免拆分时把可变量拷贝成值。创建即启动计时器与轮询，dispose 统一清理。
 */
export interface TurnControl {
  readonly signal: AbortSignal;
  abort(reason?: unknown): void;
  /** 首字已就绪的耗时（相对路由入口）；还没出字时为 null。 */
  readonly readyMs: number | null;
  /** 第一次出字：记下就绪耗时并停掉首字截止计时器。 */
  markReady(): number;
  stopFirstTokenTimer(): void;
  /** 把首字截止推迟到 deadlineMs（相对路由入口）；只延长，计时器已停或已到点时不动并返回 false。 */
  extendFirstTokenDeadline(deadlineMs: number): boolean;
  recordFirstTokenTimeout(): void;
  /** 观测行已写入；若截止已先到，补记超时。 */
  markObservationBegun(): void;
  readonly observationBegun: boolean;
  /** 首字检查点写入；结算前必须等它完成。 */
  checkpoint: Promise<void> | undefined;
  observationError(err: unknown): void;
  dispose(): void;
}

/** 首字截止计时器（相对路由入口）。派发前可以延长；停掉之后不再重启，避免出字或用户停止后又被超时中止。 */
function createFirstTokenDeadline(
  initialDeadlineMs: number,
  requestStartedAt: number,
  onElapsed: () => void
) {
  let deadlineMs = initialDeadlineMs;
  let stopped = false;
  const arm = () =>
    setTimeout(onElapsed, Math.max(1, deadlineMs - (performance.now() - requestStartedAt)));
  let timer = arm();
  return {
    get deadlineMs() {
      return deadlineMs;
    },
    stop: () => {
      stopped = true;
      clearTimeout(timer);
    },
    extend: (nextDeadlineMs: number): boolean => {
      if (stopped || nextDeadlineMs <= deadlineMs) return false;
      deadlineMs = nextDeadlineMs;
      clearTimeout(timer);
      timer = arm();
      return true;
    },
  };
}

/** 普通聊天一轮最多写多久 */
const CHAT_TURN_LIMIT_MS = 110_000;

export function createTurnControl(input: {
  turn: { historyId: string; revision: number; continues?: string };
  sessionId: string;
  userId: string;
  requestedModelId: string;
  deadlineMs: number;
  requestStartedAt: number;
  turnStartedAt: number;
  cardFormat: CardFormat;
  history: ConversationHistoryRepository;
  observations: GenerationObservationRepository;
  log: RequestLogger;
}): TurnControl {
  const { turn, sessionId, log, observations } = input;
  const limitMs =
    input.cardFormat === 'advanced' ? ADVANCED_CHAT_TURN_LIMIT_MS : CHAT_TURN_LIMIT_MS;
  let observationBegun = false;
  let readyMs: number | null = null;
  let firstTokenDeadlineElapsed = false;
  let firstTokenTimeoutRecorded = false;
  const observationError = (err: unknown) =>
    log.sys.warn(
      { err, event: 'conversation.first_token.observation_failed', historyId: turn.historyId },
      '首 token 观测未写入'
    );
  const recordFirstTokenTimeout = (): void => {
    // Engineering telemetry must not depend on the receipt write being available.
    if (!firstTokenDeadlineElapsed)
      observeChatFirstToken({
        requestedModel: input.requestedModelId,
        stage: 'timeout',
        deadlineMs: firstTokenDeadline.deadlineMs,
      });
    firstTokenDeadlineElapsed = true;
    if (!observationBegun || firstTokenTimeoutRecorded) return;
    firstTokenTimeoutRecorded = true;
    void observations
      .markServer(turn.historyId, { first_token_timeout: true, server_timeout_stage: 'global' })
      .catch(observationError);
  };
  const controller = new AbortController();
  const firstTokenDeadline = createFirstTokenDeadline(
    input.deadlineMs,
    input.requestStartedAt,
    () => {
      recordFirstTokenTimeout();
      controller.abort(new FirstTokenDeadlineError());
    }
  );
  const stopFirstTokenTimer = firstTokenDeadline.stop;
  const timeout = setTimeout(
    () => controller.abort(new GenerationAbortReason('EXECUTION_DEADLINE')),
    Math.max(1, limitMs - (Date.now() - input.turnStartedAt))
  );
  let stopped = false;
  let pollTimer: NodeJS.Timeout | undefined;
  const pollCancellation = async (): Promise<void> => {
    try {
      const row = await input.history.requireTurnState(turn.historyId);
      if (row.llm_finish_reason === 'user_cancelled') stopFirstTokenTimer();
      if (row.status !== 'streaming' || row.llm_finish_reason !== null)
        controller.abort(
          new GenerationAbortReason(
            row.llm_finish_reason === 'user_cancelled' ? 'USER_STOP' : 'TURN_TERMINAL'
          )
        );
    } catch (err) {
      log.sys.warn(
        {
          event: 'conversation.cancel.poll_failed',
          err,
          sessionId,
          historyId: turn.historyId,
        },
        '检查生成取消状态失败'
      );
    }
    if (!stopped && !controller.signal.aborted)
      pollTimer = setTimeout(() => void pollCancellation(), 1_000);
  };
  pollTimer = setTimeout(() => void pollCancellation(), 1_000);
  beginActiveDelivery(turn.historyId, input.userId, sessionId, turn.revision, {
    prefix: turn.continues,
    keepMs: limitMs + 15_000,
  });

  return {
    signal: controller.signal,
    abort: (reason?: unknown) => controller.abort(reason),
    get readyMs() {
      return readyMs;
    },
    markReady: () => {
      readyMs ??= performance.now() - input.requestStartedAt;
      stopFirstTokenTimer();
      return readyMs;
    },
    stopFirstTokenTimer,
    extendFirstTokenDeadline: (nextDeadlineMs: number) =>
      !firstTokenDeadlineElapsed && firstTokenDeadline.extend(nextDeadlineMs),
    recordFirstTokenTimeout,
    markObservationBegun: () => {
      observationBegun = true;
      if (firstTokenDeadlineElapsed) recordFirstTokenTimeout();
    },
    get observationBegun() {
      return observationBegun;
    },
    checkpoint: undefined,
    observationError,
    dispose: () => {
      endActiveDelivery(turn.historyId);
      stopFirstTokenTimer();
      stopped = true;
      clearTimeout(timeout);
      if (pollTimer) clearTimeout(pollTimer);
    },
  };
}
