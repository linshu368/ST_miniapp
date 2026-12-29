import {
  FIRST_TOKEN_FALLBACK_MODEL_ID,
  fallbackProviderPreferences,
  isRelayProvider,
  llmProviderKeyEnv,
  resolveFallbackProviders,
} from '@miniapp/shared';
import type { ModelBillingContext } from '../../platform/model-tiers.js';
import {
  observeGenerationDispatch,
  observeGenerationPrepare,
} from '../../lib/engineering-observability.js';
import { resolveProviderUpstream, forwardToUpstream } from './upstream.js';
import {
  forwardWithFirstTokenFallback,
  type PersistGate,
  type TransportModel,
} from './first-token-fallback.js';
import { buildUpstreamBody } from './generation-body.js';
import {
  learnSurplusReasoningRejection,
  surplusReasoningBody,
  surplusThinkingEnabled,
} from './providers/surplus-reasoning.js';
import { revealsReasoning } from './reasoning-display.js';
import { forwardSurplusCall } from './providers/surplus-call-transport.js';
import { forwardRelayCall } from './providers/relay-call-transport.js';
import {
  freeZonePrimaryRoute,
  sendWithSurplusFloor,
  surplusRouteBody,
  surplusRouteHeaders,
  surplusRouteProvider,
  type SurplusRoute,
} from './providers/surplus-route.js';
import type { UpstreamTiming } from './upstream-timing.js';
import { recordLlmCall } from './costs/call-ledger.js';
import { noteFreeZonePrimaryCall } from '../free-zone/unroutable-guard.js';
import { fallbackCallFact, primaryCallEnd, type TurnFacts } from './turn-outcome.js';
import { createShadowHooks, SHADOW_PRIMARY_ENABLED } from './shadow-primary.js';
import type {
  GenerationRequest,
  GenerationPreparation,
  GenerationLogger,
  GenerationMessage,
} from './types.js';

export interface ExecutionObservation {
  startedAt: number;
  prepared: boolean;
  directDispatched: boolean;
  directDispatchedAt: number;
  headersMs?: number;
  firstTokenMs?: number;
  signalOutcome?: 'timeout' | 'cancelled';
  provider: string;
  model: string;
  /** 聊天成功率指标用（turn-outcome.ts） */
  turn?: TurnFacts;
}

type DispatchInput = {
  request: GenerationRequest;
  prepared: GenerationPreparation;
  signal: AbortSignal;
  observation: ExecutionObservation;
  log: GenerationLogger;
};

export function missingProviderKey(input: DispatchInput): Error | null {
  const { request, log } = input;
  const { keySlot } = request.model;
  if (resolveProviderUpstream(request.model.provider, undefined, keySlot).apiKey) return null;
  const apiKeyEnv = llmProviderKeyEnv(request.model.provider, keySlot);
  const err = new Error(`${apiKeyEnv} is required for ${request.model.provider} generation`);
  log.sys.error(
    {
      event: 'llm.upstream.missing_key',
      err,
      userId: request.userId,
      sessionId: request.sessionId ?? null,
      provider: request.model.provider,
      model: request.model.providerModelId,
    },
    'upstream provider API key is missing'
  );
  return err;
}

function createForward(input: DispatchInput) {
  const { request, prepared, signal, observation } = input;
  return async (
    model: TransportModel,
    attemptSignal: AbortSignal,
    onDispatch?: () => void,
    attempt?: { role: 'primary' | 'fallback'; timing: UpstreamTiming; gate?: PersistGate }
  ): Promise<Response> => {
    // 槽位只属于目录选中的那个模型：首发（同供应商同模型）用它，兜底各走自己的默认 key
    const isCatalogModel =
      model.provider === request.model.provider &&
      model.providerModelId === request.model.providerModelId;
    const route = resolveProviderUpstream(
      model.provider,
      model.providerModelId,
      isCatalogModel ? request.model.keySlot : undefined
    );
    if (!route.apiKey) throw new Error(`Missing key for ${model.provider}`);
    const preferences = dispatchPreferences(request, prepared, model, attempt?.role);
    const isFallback = attempt?.role === 'fallback';
    const actualRequest = {
      ...request,
      // 采样参数是为首发模型调的，兜底不带：万一首发是因为它被拒，兜底不能再被拒一次
      ...(isFallback ? { sampling: {} } : {}),
      model: {
        ...request.model,
        ...model,
        openRouterModelId: model.providerModelId,
        // 兜底（含出字后重写）不带首发的折扣底线和供应商白名单
        freeZone: isFallback ? undefined : request.model.freeZone,
      },
    };
    const surplusRoute =
      actualRequest.model.provider === 'surplus'
        ? resolveSurplusRoute(actualRequest.model, isFallback ? undefined : prepared.surplusRoute)
        : undefined;
    const buildBody = (activeRoute: SurplusRoute | undefined) => ({
      ...buildUpstreamBody(actualRequest, preferences),
      ...surplusRouteBody(activeRoute),
      // 深度思考开关：Surplus 按模型声明的写法、按供应商的规矩发思考强度（其他供应商不受影响）
      ...(actualRequest.model.provider === 'surplus'
        ? surplusReasoningBody(
            isFallback ? prepared.fallbackSurplusReasoning : prepared.surplusReasoning,
            surplusThinkingEnabled(
              actualRequest.model.providerModelId,
              actualRequest.thinkingEnabled ?? true
            ),
            surplusRouteProvider(activeRoute),
            actualRequest.model.providerModelId
          )
        : {}),
    });
    const body = buildBody(surplusRoute);
    const dispatch = async () => {
      signal.throwIfAborted();
      attemptSignal.throwIfAborted();
      onDispatch?.();
      markPrepared(observation);
      if (!onDispatch) {
        observation.directDispatched = true;
        observation.directDispatchedAt = performance.now();
        observeGenerationDispatch({
          provider: model.provider,
          model: model.providerModelId,
          role: 'primary',
          phase: 'generation',
          dispatchOffsetMs: performance.now() - observation.startedAt,
        });
      }
      // 白名单钉住的那家（畅聊候选、付费规则的「只走」第一家）；兜底不学
      const pinnedProvider = isFallback ? undefined : surplusRoute?.providers?.[0];
      const send = (activeRoute: SurplusRoute | undefined) => {
        const headers = surplusRouteHeaders(activeRoute);
        return forwardToUpstream({
          ...route,
          method: 'POST',
          body: JSON.stringify(activeRoute === surplusRoute ? body : buildBody(activeRoute)),
          signal: attemptSignal,
          timing: attempt?.timing,
          ...(Object.keys(headers).length > 0 ? { headers } : {}),
        });
      };
      // 首发凑不到折扣底线时 Surplus 直接 404，交给兜底，不会派给更贵的卖家；兜底没有下家，去掉底线再发一次。
      const response = isFallback
        ? await sendWithSurplusFloor(surplusRoute, send)
        : await send(surplusRoute);
      if (!onDispatch) observation.headersMs = performance.now() - observation.directDispatchedAt;
      // 供应商不认 reasoning 字段：记下来，之后发给它的请求不再带（这一轮交给兜底）
      if (pinnedProvider) void learnSurplusReasoningRejection(response, pinnedProvider);
      return response;
    };
    if (isRelayProvider(model.provider))
      return forwardRelayCall({
        request: actualRequest,
        signal: attemptSignal,
        log: input.log,
        dispatch,
      });
    // 每轮一行的 Surplus 调用记录属于首发；Surplus 兜底直接发，台账另起一行、成本按请求号补查（call-costs）
    return model.provider === 'surplus' && !isFallback
      ? forwardSurplusCall({
          request: actualRequest,
          body,
          signal: attemptSignal,
          log: input.log,
          reasoning: prepared.surplusReasoning,
          gate: attempt?.gate,
          dispatch,
        })
      : dispatch();
  };
}

/**
 * Surplus 路由的来源，按优先级：兜底自带 surplusRoute → 畅聊候选首发的 freeZone（折扣底线 + 白名单 +
 * 候选的路由目标）→ 付费档首发命中的「模型供应商路由」规则（prepare 时解析）。都没有 = 统一默认。
 */
function resolveSurplusRoute(
  model: {
    surplusRoute?: SurplusRoute;
    freeZone?: Parameters<typeof freeZonePrimaryRoute>[0];
  },
  catalogRoute: SurplusRoute | undefined
): SurplusRoute | undefined {
  if (model.surplusRoute) return model.surplusRoute;
  return model.freeZone ? freeZonePrimaryRoute(model.freeZone) : catalogRoute;
}

/** 这一轮的兜底目标：畅聊专用兜底（Surplus），否则 OpenRouter + 模型目录兜底 */
export function fallbackTarget(model: GenerationRequest['model']): TransportModel {
  return (
    model.firstTokenPolicy?.fallback ?? {
      provider: 'openrouter',
      providerModelId: model.firstTokenPolicy?.fallbackModelId ?? FIRST_TOKEN_FALLBACK_MODEL_ID,
    }
  );
}

/**
 * 出字后兜底（中断或拒答 → 擦掉重写）的上游调用：固定走首字兜底同一个目标，
 * 思考参数与首发、首字兜底一样跟用户开关走（用户定 2026-11-27，不再强制关思考）。
 */
export interface RecoveryForward {
  model: TransportModel;
  send(messages: GenerationMessage[], signal: AbortSignal): Promise<Response>;
}

export function createRecoveryForward(input: DispatchInput): RecoveryForward {
  const model = fallbackTarget(input.request.model);
  return {
    model,
    send: (messages, signal) =>
      createForward({
        ...input,
        request: { ...input.request, messages },
        // 传一个空 onDispatch：这次调用不算首发直连，不改动本轮的首发观测。
      })(model, signal, () => undefined, {
        role: 'fallback',
        timing: { startedAt: performance.now() },
      }),
  };
}

function markPrepared(observation: ExecutionObservation): void {
  if (observation.prepared) return;
  observation.prepared = true;
  observeGenerationPrepare({
    ...observation,
    durationMs: performance.now() - observation.startedAt,
    outcome: 'ready',
  });
}

export async function dispatchGeneration(input: DispatchInput): Promise<{
  response: Response;
  billing: ModelBillingContext;
  deliveryPersisted: Promise<void>;
}> {
  const { request, prepared, observation, signal, log } = input;
  const forward = createForward(input);
  if (!request.firstToken || !request.model.firstTokenPolicy || !request.stream) {
    return {
      response: await forward(request.model, signal),
      billing: prepared.selectedBilling,
      deliveryPersisted: Promise.resolve(),
    };
  }
  const elapsed = performance.now() - request.firstToken.requestStartedAt;
  const policy = request.model.firstTokenPolicy;
  const { freeZone } = request.model;
  // 模型目录「免费畅聊」板块的模型没有 Surplus 那套参数，只按计费上下文认出是畅聊
  const freeZoneId = request.model.billingContext?.freeZone?.candidateId;
  const historyId = request.historyId;
  const delivered = await forwardWithFirstTokenFallback({
    primary: request.model,
    requestedModelId: request.model.modelId,
    totalBudgetMs: policy.deadlineMs,
    // 显示规则：免费模型的思考过程也算出字（见 reasoning-display.ts）
    thinkingEnabled: revealsReasoning(request),
    fallbackModelId: policy.fallbackModelId,
    fallback: policy.fallback,
    primaryAttemptId: request.firstToken.primaryAttemptId,
    // 畅聊免费模型可配同时发几路主请求（运营平台候选池「并发」）
    primaryCount: request.model.freeZone?.parallelRequests ?? 1,
    timeoutMs: policy.timeoutMs,
    fallbackTimeoutMs: policy.fallbackTimeoutMs,
    remainingFirstTokenMs: policy.deadlineMs - elapsed,
    remainingObservationMs: 110_000 - elapsed,
    requestStartedAt: request.firstToken.requestStartedAt,
    signal,
    store: request.firstToken.store,
    deferPersistence: request.firstToken.deferPersistence,
    onReady: request.firstToken.onReady,
    forward,
    // apipaths 首发输给兜底后后台续跑攒样本（只记指标与日志，见 shadow-primary.ts；目前已关）
    ...(SHADOW_PRIMARY_ENABLED && request.model.provider === 'apipaths' && historyId
      ? {
          shadow: createShadowHooks({
            request,
            lane: freeZoneId ? 'free_zone' : 'chat',
            log,
          }),
        }
      : {}),
    // 每一路调用（收费轮与畅聊、含并发落败、被取消的、兜底）都记进 ops.llm_calls，事后补成本，
    // 每轮总成本 = 全部调用之和；畅聊候选池（Surplus）模型的主请求另外数连续拒单，够多就自动下架（unroutable-guard.ts）
    onCallSettled: (call) => {
      if (call.role === 'primary') observation.turn?.primaryCallEnds.push(primaryCallEnd(call));
      else if (observation.turn) observation.turn.fallbackCall = fallbackCallFact(call);
      if (historyId) {
        recordLlmCall(
          {
            ...call,
            chatHistoryId: historyId,
            lane: freeZoneId ? 'free_zone' : 'chat',
            candidateId: freeZoneId ?? null,
          },
          log.sys
        );
      }
      if (freeZone && call.role === 'primary') {
        noteFreeZonePrimaryCall({
          candidateId: freeZone.candidateId,
          providers: freeZone.providers,
          httpStatus: call.httpStatus,
        });
      }
    },
    onObservationError: (err) =>
      log.sys.warn(
        { err, event: 'llm.attempt.observation_failed', historyId: request.historyId },
        'Model attempt observation could not be confirmed'
      ),
  });
  observation.provider = delivered.model.provider;
  observation.model = delivered.model.providerModelId;
  if (observation.turn) observation.turn.deliveredRole = delivered.role;
  return {
    response: delivered.response,
    billing: {
      ...prepared.selectedBilling,
      provider: delivered.model.provider,
      providerModelId: delivered.model.providerModelId,
    },
    deliveryPersisted: delivered.deliveryPersisted,
  };
}

function dispatchPreferences(
  request: GenerationRequest,
  prepared: GenerationPreparation,
  model: TransportModel,
  role?: 'primary' | 'fallback'
) {
  // OpenRouter 专有的供应商偏好；Surplus 兜底有自己的路由
  if (model.provider !== 'openrouter') return null;
  let preferences =
    prepared.routingPreferences[prepared.routingModelIds.indexOf(model.providerModelId)] ?? null;
  const racesSameModel =
    role !== undefined &&
    request.model.provider === 'openrouter' &&
    request.model.providerModelId ===
      (request.model.firstTokenPolicy?.fallbackModelId ?? FIRST_TOKEN_FALLBACK_MODEL_ID);
  if (role === 'fallback' || racesSameModel) {
    const providers =
      request.model.firstTokenPolicy?.fallbackProviders ??
      resolveFallbackProviders({ fallback_model_id: model.providerModelId });
    // 兜底型号没配专用优先供应商（目录 fallback_provider_routes 里没有它）：按「模型供应商路由」里
    // 这个模型自己的规则发，和它作首发时一模一样——不加 sort、不反转顺序，也不改同型号首发的请求。
    if (providers)
      preferences = fallbackProviderPreferences(
        preferences,
        racesSameModel && role === 'fallback' ? [providers[1], providers[0]] : providers
      );
  }
  return preferences;
}
