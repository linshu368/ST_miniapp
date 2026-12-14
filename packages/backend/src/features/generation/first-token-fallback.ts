import { randomUUID } from 'node:crypto';
import {
  DEFAULT_FALLBACK_TOKEN_TIMEOUT_MS,
  FIRST_TOKEN_FALLBACK_MODEL_ID,
  type LlmModelProvider,
} from '@miniapp/shared';
import type { AttemptObservation } from '../../infrastructure/repositories/GenerationObservationRepository.js';
import type { UpstreamTiming } from './upstream-timing.js';
import type { SurplusRoute } from './providers/surplus-route.js';
import { createLeadingThinkingSplitter, readExposedReasoning } from './upstream.js';
import {
  observeChatFirstToken,
  observeGenerationAttempt,
  observeGenerationDispatch,
  type AttemptOutcome,
} from '../../lib/engineering-observability.js';

type PreTokenRejection = Extract<AttemptOutcome, 'filtered' | 'length'>;

export interface TransportModel {
  provider: LlmModelProvider;
  providerModelId: string;
  /** 只对 Surplus：这一路自己的路由参数（畅聊专用兜底）。不设时首发按 freeZone 生成 */
  surplusRoute?: SurplusRoute;
}
/**
 * 多路主请求（畅聊免费模型并发）时，每一路的落库写入要等分出胜负：
 * 胜出的那一路（全都没出字时取最后结束的那一路）才真正写进这一轮唯一的主请求记录，其余丢弃。
 * 只有一路时不用。
 */
export interface PersistGate {
  owns(): Promise<boolean>;
}

/** 一次真正发出的上游调用结束（胜出、落败、取消、报错）时的事实，用于事后核算花费 */
export interface SettledCall {
  role: 'primary' | 'fallback';
  /** 第几路：并发主请求 0–2，兜底 0 */
  slot: number;
  provider: LlmModelProvider;
  providerModelId: string;
  dispatchedAt: string;
  endReason: NonNullable<AttemptObservation['end_reason']>;
  /** Surplus 请求号（响应头 x-si-request-id），响应头前就停下的没有 */
  requestId: string | null;
  generationId: string | null;
  /** 上游响应状态码；响应头前就停下的没有 */
  httpStatus: number | null;
  /** 出字前被拒的细分（内容过滤 / 撞长度上限），看板「兜底失败原因」用 */
  preTokenOutcome?: PreTokenRejection | null;
  /** 这一路所属的 attempt（多路主请求共用 primaryAttemptId 这一条） */
  attemptId: string;
  /**
   * 这一路是否代表该 attempt：单路恒为真；多路主请求等定出胜者（或全部失败时最后结束的那一路）才有结果。
   * 调用台账用它决定写进 attempt 那一行，还是另起一行。
   */
  ownsAttempt(): Promise<boolean>;
}

export interface FirstTokenAttemptStore {
  prepareFallback(attempt: AttemptObservation, triggeredMs: number): Promise<void>;
  observe(attempt: AttemptObservation): Promise<void>;
  selectDelivery(attempt: AttemptObservation): Promise<void>;
}

/** The total first-token deadline is separate from the selected response's lifetime. */
export class FirstTokenDeadlineError extends Error {
  constructor(readonly stage: 'global' | 'primary' | 'fallback' = 'global') {
    super('这次响应有点慢，请重试。');
    this.name = 'FirstTokenDeadlineError';
  }
}

class LostFirstTokenRace extends Error {}

/** 影子续跑到了上限（从首发派发起算） */
export class ShadowCapReached extends Error {}

/** 影子没出字就结束的原因 */
export type ShadowNoOutputReason =
  | 'timeout'
  | 'cancelled'
  | 'upstream_error'
  | 'stream_interrupted';

/**
 * 首发输给首字兜底后不取消、在后台续跑（只给 apipaths，见 shadow-primary.ts）：用户只看兜底那一路，
 * 影子只用来攒首发自己的真实首字、中断、拒答样本。输掉的那一刻照旧按 race_lost 记首发（attempt、台账、
 * primary_outcome 都与真正取消时一致），之后的结果只交给这些回调。
 */
export interface ShadowHooks {
  /** 从首发派发起算最多续跑多久 */
  capMs: number;
  /** 进入影子后，本轮信号里只有这些中止原因（用户停止）会停掉影子；本轮写完、首字总时限都不停 */
  stopsShadow(reason: unknown): boolean;
  /** 首发出字：接手剩下的流（含已读到的部分）；读完后调 done 撤掉上限计时 */
  onFirstToken(
    response: Response,
    info: { firstTokenMs: number; signal: AbortSignal; done(): void }
  ): void;
  /** 没出字就结束 */
  onNoOutput(info: {
    reason: ShadowNoOutputReason;
    observedMs: number;
    httpStatus: number | null;
  }): void;
}

/** 畅聊专用兜底（Surplus）：不占台账里代表 attempt 的那一行（每轮唯一 llm_calls_surplus_attempt_turn_idx，属于首发） */
const isSurplusFallback = (attempt: Attempt): boolean =>
  attempt.observation.role === 'fallback' && attempt.model.provider === 'surplus';

interface Peeked {
  response: Response;
  observation: AttemptObservation;
  replay(): Response;
}

interface Attempt {
  model: TransportModel;
  observation: AttemptObservation;
  controller: AbortController;
  signal: AbortSignal;
  prepared: Promise<void>;
  startedAt: number;
  timing: UpstreamTiming;
  finished: boolean;
  recorded: boolean;
  writes: Promise<void>;
  content: string;
  reasoning: string;
  truncated: boolean;
  /** 多路主请求时才有：决定这一路的写入要不要真正落库 */
  gate?: PersistGate;
  /** 输给兜底后进入影子续跑（见 ShadowHooks）；shadowEnded = 已经交给回调 */
  shadowing: boolean;
  shadowEnded: boolean;
  shadowTimer?: ReturnType<typeof setTimeout>;
  /** 影子没出字就结束时的原因（peek 正常返回、没抛错的那几种） */
  noOutputReason?: ShadowNoOutputReason;
  slot: number;
  requestId: string | null;
  stop(): void;
}

const DIAGNOSTIC_TEXT_LIMIT = 2048;

export async function forwardWithFirstTokenFallback(input: {
  primary: TransportModel;
  /** Stable selected catalog ID, only for non-authoritative telemetry. */
  requestedModelId?: string;
  totalBudgetMs?: number;
  /** Only reasoning enabled for browser display can win delivery. */
  thinkingEnabled?: boolean;
  deferPersistence?: boolean;
  onReady?: () => void;
  fallbackModelId?: string;
  /** 兜底目标；不设 = OpenRouter + fallbackModelId */
  fallback?: TransportModel;
  primaryAttemptId: string;
  /**
   * 同时发几路主请求（默认 1）。先出字的胜出、其余取消；全部失败或到 timeoutMs 才启动兜底，
   * 之后所有还在跑的主请求和兜底一起竞争。所有主请求共用 primaryAttemptId 这一条记录。
   */
  primaryCount?: number;
  /** Starts the other attempt; it never expires an already dispatched primary. */
  timeoutMs: number;
  /** Reserve for starting fallback when preparation has used most of the total budget. */
  fallbackTimeoutMs?: number;
  remainingFirstTokenMs: number;
  remainingObservationMs: number;
  requestStartedAt: number;
  signal: AbortSignal;
  store: FirstTokenAttemptStore;
  forward(
    model: TransportModel,
    signal: AbortSignal,
    onDispatch: () => void,
    attempt: { role: 'primary' | 'fallback'; timing: UpstreamTiming; gate?: PersistGate }
  ): Promise<Response>;
  onObservationError(error: unknown): void;
  /** 每次真正发出的调用结束时各报一次（含并发落败、被取消的）：核算花费与兜底结果计数 */
  onCallSettled?(call: SettledCall): void;
  /** 只给 apipaths 首发：输给兜底后后台续跑 */
  shadow?: ShadowHooks;
}): Promise<{
  response: Response;
  model: TransportModel;
  role: 'primary' | 'fallback';
  firstTokenAt: number;
  deliveryPersisted: Promise<void>;
}> {
  input.signal.throwIfAborted();
  if (input.remainingFirstTokenMs <= 0) throw new FirstTokenDeadlineError();
  const fallbackModelId = input.fallbackModelId ?? FIRST_TOKEN_FALLBACK_MODEL_ID;
  const reserveMs = input.fallbackTimeoutMs ?? DEFAULT_FALLBACK_TOKEN_TIMEOUT_MS;
  const deadlineAt = performance.now() + input.remainingFirstTokenMs;
  let thresholdTimer: ReturnType<typeof setTimeout> | undefined;
  let deadlineTimer: ReturnType<typeof setTimeout> | undefined;
  let settled = false;
  let primaries: Attempt[] = [];
  let fallback: Attempt | undefined;
  // 多路主请求共用一条主请求记录：分出胜负前谁都不写，定下来后只放行这一路
  let decideSlot!: (owner: Attempt) => void;
  let slotDecided = false;
  const slotOwner = new Promise<Attempt>((resolve) => {
    decideSlot = (owner) => {
      if (slotDecided) return;
      slotDecided = true;
      resolve(owner);
    };
  });
  const allPrimariesFinished = () => primaries.every((item) => item.finished);
  let lastFailure: { attempt: Attempt; result?: Peeked; error?: unknown } | undefined;
  let resolveSelected!: (value: { attempt: Attempt; result: Peeked }) => void;
  let rejectSelected!: (reason: unknown) => void;
  const selection = new Promise<{ attempt: Attempt; result: Peeked }>((resolve, reject) => {
    resolveSelected = resolve;
    rejectSelected = reject;
  });
  const clearFirstTokenTimers = () => {
    clearTimeout(thresholdTimer);
    clearTimeout(deadlineTimer);
  };
  const assertBudget = () => {
    input.signal.throwIfAborted();
    if (performance.now() >= deadlineAt) throw new FirstTokenDeadlineError();
  };
  const record = (attempt: Attempt) => {
    const snapshot = { ...attempt.observation };
    attempt.writes = attempt.writes
      .then(async () => {
        await attempt.prepared;
        if (attempt.gate && !(await attempt.gate.owns())) return;
        await input.store.observe(snapshot);
      })
      .catch(input.onObservationError);
  };
  const recordTerminal = (
    attempt: Attempt,
    reason: NonNullable<AttemptObservation['end_reason']>,
    telemetryOutcome?: PreTokenRejection
  ) => {
    if (attempt.recorded) return;
    attempt.recorded = true;
    // 所有主请求都结束了还没人胜出：最后结束的那一路代表这一轮的主请求
    if (attempt.gate && primaries.every((item) => item.recorded)) decideSlot(attempt);
    attempt.observation.end_reason = reason;
    if (attempt.observation.dispatched_at) {
      attempt.observation.observed_until_ms = performance.now() - attempt.startedAt;
      input.onCallSettled?.({
        role: attempt.observation.role,
        slot: attempt.slot,
        provider: attempt.model.provider,
        providerModelId: attempt.model.providerModelId,
        dispatchedAt: attempt.observation.dispatched_at,
        endReason: reason,
        requestId: attempt.requestId,
        generationId: attempt.observation.generation_id ?? null,
        httpStatus: attempt.observation.http_status ?? null,
        preTokenOutcome: telemetryOutcome ?? null,
        attemptId: attempt.observation.id,
        // Surplus 兜底不占 attempt 那一行：每轮只有一行「代表 attempt」的 Surplus 台账（唯一索引），属于首发
        ownsAttempt: attempt.gate
          ? attempt.gate.owns
          : () => Promise.resolve(!isSurplusFallback(attempt)),
      });
    }
    // 落败片段存在台账里「代表 attempt」的那一行；Surplus 兜底没有那一行（见上），带上它观测函数会以兜底身份
    // 再插一行 Surplus 台账、撞每轮唯一索引，整条观测（耗时、结束原因）一起回滚。所以 Surplus 兜底落败只记观测、不留片段。
    if (lostRace(attempt) && !isSurplusFallback(attempt)) {
      attempt.observation.discarded_response = {
        reason: 'race_lost',
        content: attempt.content,
        reasoning: attempt.reasoning,
        truncated: attempt.truncated,
      };
    }
    // 仅投影无正文的诊断；业务 observe/checkpoint/交付身份写入继续原样执行。
    observeGenerationAttempt({
      provider: attempt.model.provider,
      model: attempt.model.providerModelId,
      role: attempt.observation.role,
      outcome: lostRace(attempt) ? 'race_lost' : (telemetryOutcome ?? reason),
      dispatched: Boolean(attempt.observation.dispatched_at),
      durationMs: attempt.observation.observed_until_ms,
      headersMs: attempt.observation.headers_ms,
      firstTokenMs: attempt.observation.first_token_ms,
      timing: attempt.timing,
    });
    record(attempt);
  };
  const abortAttempt = (attempt: Attempt | undefined, reason: unknown) => {
    if (!attempt || attempt.controller.signal.aborted) return;
    attempt.controller.abort(reason);
    attempt.stop();
    // A response/header implementation may ignore abort. Record the stop without waiting for it.
    // The microtask also lets an already resolved read preserve its received diagnostic fragment.
    queueMicrotask(() =>
      recordTerminal(
        attempt,
        reason instanceof FirstTokenDeadlineError ? 'first_token_deadline' : 'cancelled'
      )
    );
  };
  const lostRace = (attempt: Attempt) =>
    attempt.shadowing || attempt.controller.signal.reason instanceof LostFirstTokenRace;
  /** 兜底胜出时，apipaths 首发（单路、已发出、还在跑）转影子；其余照旧取消 */
  const loseRace = (attempt: Attempt, winner: Attempt) => {
    const shadow = input.shadow;
    if (
      !shadow ||
      attempt.observation.role !== 'primary' ||
      winner.observation.role !== 'fallback' ||
      primaries.length !== 1 ||
      attempt.finished ||
      attempt.controller.signal.aborted ||
      !attempt.observation.dispatched_at
    )
      return abortAttempt(attempt, new LostFirstTokenRace());
    attempt.shadowing = true;
    // 与真正取消时记得一模一样：attempt 行、台账、primary_outcome、attempt 指标都是 race_lost
    recordTerminal(attempt, 'cancelled');
    const remaining = shadow.capMs - (performance.now() - attempt.startedAt);
    attempt.shadowTimer = setTimeout(
      () => abortAttempt(attempt, new ShadowCapReached()),
      Math.max(0, remaining)
    );
  };
  /** 可转影子的首发不挂本轮信号，这里转发：没进影子时照常停；进了影子只认 stopsShadow（用户停止） */
  const followTurnSignal = (attempt: Attempt) => {
    if (!input.shadow || attempt.signal !== attempt.controller.signal) return;
    const relay = () => {
      if (!attempt.shadowing || input.shadow?.stopsShadow(input.signal.reason))
        abortAttempt(attempt, input.signal.reason);
    };
    input.signal.addEventListener('abort', relay, { once: true });
  };
  const handOffShadow = (attempt: Attempt, result: Peeked) => {
    if (attempt.shadowEnded) return;
    attempt.shadowEnded = true;
    input.shadow?.onFirstToken(result.replay(), {
      firstTokenMs: attempt.observation.first_token_ms ?? 0,
      signal: attempt.signal,
      done: () => clearTimeout(attempt.shadowTimer),
    });
  };
  const endShadowWithoutOutput = (attempt: Attempt) => {
    if (attempt.shadowEnded) return;
    attempt.shadowEnded = true;
    clearTimeout(attempt.shadowTimer);
    const reason = attempt.controller.signal.reason;
    input.shadow?.onNoOutput({
      reason:
        reason instanceof ShadowCapReached
          ? 'timeout'
          : attempt.controller.signal.aborted
            ? 'cancelled'
            : (attempt.noOutputReason ?? 'upstream_error'),
      observedMs: performance.now() - attempt.startedAt,
      httpStatus: attempt.observation.http_status ?? null,
    });
  };
  const fail = (error: unknown) => {
    if (settled) return;
    settled = true;
    clearFirstTokenTimers();
    for (const item of primaries) abortAttempt(item, error);
    abortAttempt(fallback, error);
    rejectSelected(error);
  };
  const externalAbort = () => fail(input.signal.reason);
  input.signal.addEventListener('abort', externalAbort, { once: true });
  deadlineTimer = setTimeout(
    () => fail(new FirstTokenDeadlineError()),
    input.remainingFirstTokenMs
  );

  const createAttempt = (
    model: TransportModel,
    role: 'primary' | 'fallback',
    id: string,
    slot = 0
  ): Attempt => {
    const controller = new AbortController();
    // 可能转影子的首发不挂本轮信号：本轮写完、首字总时限之后它还要能跑。本轮中止由 followTurnSignal 转发。
    const shadowable = role === 'primary' && Boolean(input.shadow);
    return {
      model,
      observation: { id, role, provider: model.provider, model: model.providerModelId },
      controller,
      signal: shadowable ? controller.signal : AbortSignal.any([input.signal, controller.signal]),
      shadowing: false,
      shadowEnded: false,
      prepared: Promise.resolve(),
      startedAt: performance.now(),
      timing: { startedAt: performance.now() },
      finished: false,
      recorded: false,
      writes: Promise.resolve(),
      content: '',
      reasoning: '',
      truncated: false,
      slot,
      requestId: null,
      stop: () => {},
    };
  };
  const capture = (attempt: Attempt, kind: 'content' | 'reasoning', text: string) => {
    const remaining = DIAGNOSTIC_TEXT_LIMIT - attempt[kind].length;
    if (text.length > remaining) attempt.truncated = true;
    if (remaining > 0) {
      const fragment = text.slice(0, remaining);
      // JSONB rejects an isolated UTF-16 high surrogate; never split an emoji at the cap.
      const safe = /[\uD800-\uDBFF]$/.test(fragment) ? fragment.slice(0, -1) : fragment;
      if (safe.length !== fragment.length) attempt.truncated = true;
      attempt[kind] += safe;
    }
  };

  const claim = (attempt: Attempt, result: Peeked): void => {
    if (attempt.shadowing) return handOffShadow(attempt, result);
    assertBudget();
    if (settled) return;
    // There is no await between the deadline check, winner lock and cancelling the other request.
    settled = true;
    clearFirstTokenTimers();
    if (attempt.gate) decideSlot(attempt);
    recordTerminal(attempt, 'first_token_observed');
    for (const other of [...primaries, fallback])
      if (other && other !== attempt) loseRace(other, attempt);
    observeChatFirstToken({
      requestedModel: input.requestedModelId ?? 'unknown',
      stage: 'selected',
      deadlineMs: input.totalBudgetMs,
      triggerMs: input.timeoutMs,
      winner: attempt.observation.role,
      fallbackDispatched: Boolean(fallback?.observation.dispatched_at),
      elapsedMs: performance.now() - input.requestStartedAt,
    });
    try {
      input.onReady?.();
      resolveSelected({ attempt, result });
    } catch (error) {
      abortAttempt(attempt, error);
      rejectSelected(error);
    }
  };

  const peek = async (attempt: Attempt): Promise<Peeked> => {
    const { model, signal, observation } = attempt;
    let responseBody: ReadableStream<Uint8Array> | null = null;
    let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
    const stop = () => {
      signal.removeEventListener('abort', stop);
      void (reader ? reader.cancel() : responseBody?.cancel())?.catch(() => undefined);
    };
    attempt.stop = stop;
    const onDispatch = () => {
      assertBudget();
      signal.throwIfAborted();
      attempt.startedAt = performance.now();
      attempt.timing.startedAt = attempt.startedAt;
      observation.dispatched_at = new Date().toISOString();
      observation.dispatch_offset_ms = attempt.startedAt - input.requestStartedAt;
      observeGenerationDispatch({
        provider: model.provider,
        model: model.providerModelId,
        role: observation.role,
        dispatchOffsetMs: observation.dispatch_offset_ms,
      });
      if (observation.role === 'fallback')
        observeChatFirstToken({
          requestedModel: input.requestedModelId ?? 'unknown',
          stage: 'fallback_dispatched',
          elapsedMs: observation.dispatch_offset_ms,
          deadlineMs: input.totalBudgetMs,
          triggerMs: input.timeoutMs,
        });
      record(attempt);
      // The fallback model selected as primary still races: execute routes the
      // second attempt to the other provider, so it is never left without a backup.
      if (observation.role === 'primary' && thresholdTimer === undefined) {
        const wait = Math.min(
          input.timeoutMs,
          Math.max(0, deadlineAt - attempt.startedAt - reserveMs)
        );
        thresholdTimer = setTimeout(startFallback, wait);
      }
    };
    signal.throwIfAborted();
    const response = await input.forward(model, signal, onDispatch, {
      role: observation.role,
      timing: attempt.timing,
      ...(attempt.gate ? { gate: attempt.gate } : {}),
    });
    responseBody = response.body;
    // Some transports resolve headers after cancellation; never leave that late body open.
    if (signal.aborted) {
      stop();
      signal.throwIfAborted();
    }
    observation.headers_ms = performance.now() - attempt.startedAt;
    observation.http_status = response.status;
    observation.generation_id = response.headers.get('x-generation-id');
    if (model.provider === 'surplus')
      attempt.requestId =
        response.headers.get('x-si-request-id') ?? response.headers.get('x-request-id');
    if (!response.ok || !response.body) {
      attempt.noOutputReason = 'upstream_error';
      recordTerminal(attempt, 'upstream_error');
      stop();
      return { response, observation, replay: () => response };
    }
    reader = response.body.getReader();
    signal.addEventListener('abort', stop, { once: true });
    if (signal.aborted) {
      stop();
      signal.throwIfAborted();
    }
    const chunks: Uint8Array[] = [];
    const decoder = new TextDecoder();
    let buffer = '';
    let bytes = 0;
    let hasVisibleToken = false;
    let terminal = false;
    let terminalReason: 'upstream_error' | 'stream_interrupted' = 'stream_interrupted';
    // 只修正工程镜像分类；既有业务 end_reason/重试/结算返回保持不变。
    let telemetryOutcome: PreTokenRejection | undefined;
    let eventType = '';
    const splitter = createLeadingThinkingSplitter({
      onContent: (text) => {
        capture(attempt, 'content', text);
        if (text.trim()) hasVisibleToken = true;
      },
      onReasoning: (text) => {
        if (input.thinkingEnabled !== false && readExposedReasoning({ reasoning: text }).trim()) {
          capture(attempt, 'reasoning', text);
          hasVisibleToken = true;
        }
      },
    });
    while (true) {
      const item = await reader.read();
      if (item.done && !buffer) {
        signal.throwIfAborted();
        break;
      }
      if (!item.done && observation.first_chunk_ms === undefined)
        observation.first_chunk_ms = performance.now() - attempt.startedAt;
      if (!item.done) {
        chunks.push(item.value);
        bytes += item.value.byteLength;
      }
      if (bytes > 2 * 1024 * 1024) throw new Error('First-token prelude exceeded limit');
      buffer += item.done ? decoder.decode() + '\n' : decoder.decode(item.value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const raw of lines) {
        const line = raw.trimEnd();
        if (!line) {
          eventType = '';
          continue;
        }
        if (line.startsWith('event:')) {
          eventType = line.slice(6).trim();
          continue;
        }
        if (!line.startsWith('data:')) continue;
        if (eventType === 'error') {
          terminal = true;
          terminalReason = 'upstream_error';
          break;
        }
        if (line.slice(5).trim() === '[DONE]') {
          terminal = true;
          break;
        }
        let value: Record<string, unknown>;
        try {
          value = JSON.parse(line.slice(5).trim()) as typeof value;
        } catch {
          continue;
        }
        if (!value || typeof value !== 'object' || Array.isArray(value)) continue;
        if (!observation.generation_id && typeof value.id === 'string')
          observation.generation_id = value.id;
        const choice = Array.isArray(value.choices) ? value.choices[0] : null;
        if (value.error != null || choice?.error != null || value.type === 'error') {
          terminal = true;
          terminalReason = 'upstream_error';
          break;
        }
        const delta = choice && typeof choice === 'object' ? choice.delta : null;
        if (delta && typeof delta === 'object' && !Array.isArray(delta)) {
          const reasoning = input.thinkingEnabled !== false ? readExposedReasoning(delta) : '';
          if (reasoning.trim()) {
            capture(attempt, 'reasoning', reasoning);
            hasVisibleToken = true;
          }
          if (typeof delta.content === 'string') splitter.push(delta.content);
          if (typeof delta.refusal === 'string' && delta.refusal.trim()) {
            terminal = true;
            terminalReason = 'upstream_error';
            telemetryOutcome = 'filtered';
          }
        }
        if (typeof choice?.finish_reason === 'string' && choice.finish_reason) {
          terminal = true;
          if (choice.finish_reason === 'content_filter') telemetryOutcome = 'filtered';
          else if (choice.finish_reason === 'length') telemetryOutcome ??= 'length';
        }
        if (terminal) break;
      }
      if (item.done || terminal) splitter.finish();
      if (hasVisibleToken && observation.first_token_ms === undefined)
        observation.first_token_ms = performance.now() - attempt.startedAt;
      // Preserve only the chunk already received before abort; never perform another loser read.
      signal.throwIfAborted();
      if (!hasVisibleToken) {
        if (item.done || terminal) break;
        continue;
      }
      // 影子早已过了首字总时限，出字照样要交出去
      if (!attempt.shadowing) assertBudget();
      const replay = () => {
        const headers = new Headers(response.headers);
        if (observation.generation_id) headers.set('x-generation-id', observation.generation_id);
        let index = 0;
        return new Response(
          new ReadableStream<Uint8Array>({
            async pull(controller) {
              try {
                if (index < chunks.length) {
                  controller.enqueue(chunks[index++]);
                  return;
                }
                if (item.done) {
                  signal.removeEventListener('abort', stop);
                  controller.close();
                  return;
                }
                const next = await reader!.read();
                if (next.done) {
                  signal.removeEventListener('abort', stop);
                  controller.close();
                } else controller.enqueue(next.value);
              } catch (error) {
                controller.error(error);
              }
            },
            cancel: stop,
          }),
          { status: response.status, statusText: response.statusText, headers }
        );
      };
      const result = { response, observation, replay };
      claim(attempt, result);
      return result;
    }
    attempt.noOutputReason = terminalReason;
    recordTerminal(attempt, terminalReason, telemetryOutcome);
    stop();
    const headers = new Headers(response.headers);
    headers.delete('x-generation-id');
    return {
      response,
      observation,
      replay: () => new Response(null, { status: response.status, headers }),
    };
  };

  const runAttempt = async (attempt: Attempt) => {
    let result: Peeked | undefined;
    let error: unknown;
    try {
      if (!input.deferPersistence) await attempt.prepared;
      attempt.signal.throwIfAborted();
      result = await peek(attempt);
    } catch (caught) {
      error = caught;
      recordTerminal(
        attempt,
        caught instanceof FirstTokenDeadlineError ||
          attempt.signal.reason instanceof FirstTokenDeadlineError
          ? 'first_token_deadline'
          : attempt.signal.aborted
            ? 'cancelled'
            : 'upstream_error'
      );
      attempt.stop();
    }
    attempt.finished = true;
    if (attempt.shadowing) endShadowWithoutOutput(attempt);
    if (settled) return;
    if (input.signal.aborted || error instanceof FirstTokenDeadlineError) {
      fail(input.signal.aborted ? input.signal.reason : error);
      return;
    }
    lastFailure = { attempt, result, error };
    // 「报错立刻兜底」：多路时要所有主请求都失败了才算
    if (attempt.observation.role === 'primary' && allPrimariesFinished()) startFallback();
    if (fallback?.finished && allPrimariesFinished()) {
      settled = true;
      clearFirstTokenTimers();
      if (lastFailure.result)
        resolveSelected({ attempt: lastFailure.attempt, result: lastFailure.result });
      else rejectSelected(lastFailure.error ?? new Error('No model produced a first token'));
    }
  };

  function startFallback(): void {
    if (settled || fallback) return;
    try {
      assertBudget();
      clearTimeout(thresholdTimer);
      fallback = createAttempt(
        input.fallback ?? { provider: 'openrouter', providerModelId: fallbackModelId },
        'fallback',
        randomUUID()
      );
      const attempt = fallback;
      const intent = { ...attempt.observation };
      const triggeredMs = performance.now() - input.requestStartedAt;
      attempt.prepared = Promise.resolve().then(() =>
        input.store.prepareFallback(intent, triggeredMs)
      );
      void attempt.prepared.catch(input.onObservationError);
      void runAttempt(attempt);
    } catch (error) {
      fail(error);
    }
  }

  const skipPrimary = deadlineAt - performance.now() <= reserveMs;
  if (skipPrimary) {
    const skipped = createAttempt(input.primary, 'primary', input.primaryAttemptId);
    recordTerminal(skipped, 'budget_skipped');
    startFallback();
  } else {
    const count = Math.max(1, Math.min(3, Math.floor(input.primaryCount ?? 1)));
    primaries = Array.from({ length: count }, (_, slot) =>
      createAttempt(input.primary, 'primary', input.primaryAttemptId, slot)
    );
    if (count > 1)
      for (const attempt of primaries)
        attempt.gate = { owns: () => slotOwner.then((owner) => owner === attempt) };
    for (const attempt of primaries) {
      followTurnSignal(attempt);
      void runAttempt(attempt);
    }
  }
  try {
    const selected = await selection;
    let deliveryPersisted = Promise.resolve();
    if (selected.result.observation.first_token_ms !== undefined) {
      // A primary win must not wait for an unrelated fallback intent or diagnostic write.
      deliveryPersisted = selected.attempt.prepared.then(() =>
        input.store.selectDelivery(selected.result.observation)
      );
      void deliveryPersisted.catch(input.onObservationError);
      if (!input.deferPersistence) await deliveryPersisted;
    }
    return {
      deliveryPersisted,
      response: selected.result.replay(),
      model: selected.attempt.model,
      role: selected.attempt.observation.role,
      firstTokenAt:
        input.requestStartedAt +
        (selected.result.observation.dispatch_offset_ms ?? 0) +
        (selected.result.observation.first_token_ms ?? 0),
    };
  } catch (error) {
    for (const item of primaries) abortAttempt(item, error);
    abortAttempt(fallback, error);
    throw error;
  } finally {
    input.signal.removeEventListener('abort', externalAbort);
    clearFirstTokenTimers();
  }
}
