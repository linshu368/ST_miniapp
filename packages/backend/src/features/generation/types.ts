// 生成执行与计费出口的统一接缝。后端内部类型，不进 shared。
//
// 出口的五段是固定顺序：权威模型解析 → 免费额度预留 → 定档扣费额与余额预检
// → 上游转发与 SSE tap → 终态结算（实扣与落库）。顺序不能换：预留结果决定本轮是否免费，
// 而定档扣费额又由该结果决定，余额预检再吃这个额度。

import type { CharacterCreator, ContinuationSharer } from './billing/creator-billing.js';
import type {
  FreeZoneLimitSwitch,
  LlmKeySlot,
  LlmModelProvider,
  OpenRouterProviderPreferences,
  SurplusRouteObjective,
} from '@miniapp/shared';
import type { LlmPricingConfig, ModelBillingContext } from '../../platform/model-tiers.js';
import type { VipStrategy } from '../../platform/vip-strategy.js';
import type { FirstTokenAttemptStore, TransportModel } from './first-token-fallback.js';
import type { LlmBillingSnapshot } from '../../infrastructure/repositories/ConversationHistoryRepository.js';
import type { SseTapResult } from './upstream.js';
import type { RequestLogger } from '../../lib/logger.js';
import type { BalancePrecheck, BillingPlan } from './billing/precheck.js';
import type { SurplusReasoningResolution } from './providers/surplus-reasoning.js';
import type { SurplusRoute } from './providers/surplus-route.js';

/**
 * 生成出口的日志入口。对话链路传请求内的 requestLogger（带 reqId），
 * 没有 Fastify 上下文时退化成进程级 createLogger()，服务层因此不必绑死请求上下文。
 */
export type GenerationLogger = RequestLogger;

/** 受理这一轮时读到的 VIP 资格。之后的报价和 sync 都用它，不再重读。 */
export interface ResolvedTextEntitlement {
  active: boolean;
  validUntil: string | null;
}

/** 已解析的权威模型。 */
export interface ResolvedModel {
  /** 模型目录的 stable id */
  modelId: string;
  /** 实际路由到的上游模型 */
  provider: LlmModelProvider;
  providerModelId: string;
  openRouterModelId: string;
  /** 模型目录指定的 key 槽位；只作用于这个模型的首发，兜底各走自己的默认 key */
  keySlot?: LlmKeySlot;
  tier: 'light' | 'standard' | 'premium' | null;
  entitlement: ResolvedTextEntitlement;
  /** Same catalog snapshot as authoritative selection; avoids re-reading during admission. */
  billingContext?: ModelBillingContext;
  firstTokenPolicy?: {
    /** 兜底目标；不设 = OpenRouter + fallbackModelId（付费档位与旧行为）。畅聊专用兜底在这里给 Surplus 路由 */
    fallback?: TransportModel;
    fallbackModelId?: string;
    fallbackProviders?: [string, string];
    timeoutMs: number;
    fallbackTimeoutMs?: number;
    deadlineMs: number;
    timeoutRateTarget: number;
    catalogVersion: number;
  };
  /**
   * 畅聊免费模型。只作用于 Surplus 主调用：请求带折扣底线头、便宜的先上（providers 是上架时记下的供应商，只做记录不当白名单）；
   * 兜底不受影响（畅聊专用兜底的路由在 firstTokenPolicy.fallback.surplusRoute）。
   */
  freeZone?: {
    candidateId: string;
    providers: string[];
    minDiscountPct: number;
    /** 首发怎么挑卖家（free_zone_config 候选的 route_objective）；空 = 便宜的先上（首字优先、价格带 20%） */
    routeObjective?: SurplusRouteObjective | null;
    /** 优先供应商（provider_order，只排序不限定）；空 = 不点名 */
    preferredProvider?: string | null;
    /** 屏蔽渠道（free_zone_config.screening.blocked_providers → providers_blocked） */
    blockedProviders?: string[];
    /** 同时发几路主请求（1–3），先出字的胜出 */
    parallelRequests?: number;
  };
  /** 选中的畅聊模型今天用满、本轮换了模型：随 SSE start 下发轻提示 */
  freeZoneSwitch?: FreeZoneLimitSwitch;
}

export interface GenerationMessage {
  role: string;
  content: string;
}

export interface GenerationPreparation {
  modelId: string;
  provider: LlmModelProvider;
  providerModelId: string;
  characterId: string | null;
  pricing: LlmPricingConfig;
  selectedBilling: ModelBillingContext;
  vipStrategy: Pick<VipStrategy, 'discountRate' | 'discountVersion'>;
  routingModelIds: string[];
  routingPreferences: Array<OpenRouterProviderPreferences | null>;
  /** 作者卡的作者与是否在大厅公开；官方卡为 null。创作奖励看作者，自用折扣还要看公开。 */
  creator: CharacterCreator | null;
  /** 续章分享者（15%）；不是续章或分享者已注销为 null */
  sharer: ContinuationSharer | null;
  /** Capability evidence only; unsupported supplier effort values are never invented. */
  surplusReasoning?: SurplusReasoningResolution;
  /** 兜底是 Surplus 时，兜底模型声明的思考参数写法 */
  fallbackSurplusReasoning?: SurplusReasoningResolution;
  /** 付费档 Surplus 首发命中的「模型供应商路由」规则；畅聊候选和兜底有自己的路由，不用它 */
  surplusRoute?: SurplusRoute;
  /** One request-local read of the frozen quote and balance can overlap prompt assembly. */
  paidAdmission?: {
    userId: string;
    plan: BillingPlan;
    balance: Promise<BalancePrecheck>;
  };
}

export interface GenerationRequest {
  /** Pure reads can overlap admission; this promise never writes or dispatches. */
  preparation?: Promise<GenerationPreparation>;
  /** Conversation admission already persists this key before generation admission. */
  plannedChargeId?: string;
  userId: string;
  characterId: string | null;
  model: ResolvedModel;
  messages: GenerationMessage[];
  /** 引擎解析出的采样参数，透传给上游；空对象表示全用上游默认值 */
  sampling: Record<string, number>;
  /** 落 chat_history.user_input 的原始用户输入 */
  userInput: string;
  /** 自研引擎传入；ST 链路传 null，落库为 NULL */
  sessionId?: string | null;
  /** false = 不计入用户累计轮数、不查邀请轮数奖励（角色卡试聊）；缺省计入 */
  countsTowardUserRounds?: boolean;
  /**
   * 自研链路在调用上游前已创建的 chat_history 行。
   * 传入时生成出口更新该行的计费与 LLM 元数据；ST 链路不传，仍按原行为新增日志。
   */
  historyId?: string | null;
  stream: boolean;
  /** 可见正文的字数上限；不传按普通聊天的上限 */
  maxVisibleChars?: number;
  /** 整次生成的总时限；不传按 GENERATION_TIMEOUT_MS。会话自己的时限更短，这里只是兜底 */
  timeoutMs?: number;
  /** Defaults on; exposed reasoning is progress and never saved as reply content. */
  thinkingEnabled?: boolean;
  /** 思考过程是否显示给用户并算作出字；对话恒为 true，缺省跟 thinkingEnabled（见 reasoning-display.ts） */
  revealReasoning?: boolean;
  /** Explicit user cancellation and the conversation deadline; disconnects do not abort. */
  signal?: AbortSignal;
  /**
   * 是否为 Anthropic Claude 注入 OpenRouter 的 cache_control 断点（system 段 + 历史尾部），
   * 命中缓存可显著降低上游成本。这是相对现状的行为变更，因此 ST 链路必须传 false，
   * 由自研链路单独启用，避免污染 M3a 的「纯重构」判据。
   */
  promptCaching: boolean;
  firstToken?: {
    primaryAttemptId: string;
    requestStartedAt: number;
    store: FirstTokenAttemptStore;
    deferPersistence?: boolean;
    onReady?: () => void;
  };
}

export interface GenerationHooks {
  /** Durable recovery facts must exist before dispatch; never stores conversation content. */
  onBeforeDispatch?: (snapshot: LlmBillingSnapshot) => Promise<void>;
  /** Await the first observed provider identity before forwarding its chunk. */
  onGenerationId?: (generationId: string) => Promise<void>;
  /** Confirm the persisted charge identity and reject a turn cancelled before admission. */
  onBeforeAdmission?: (chargeId: string) => Promise<void>;
  /** Arbitrate the persisted outcome before terminal acknowledgement. */
  onBeforeSettle?: (result: SseTapResult) => Promise<SseTapResult>;
  /**
   * 上游返回 2xx、即将开始消费响应体时恰好调用一次。
   *
   * 这是「本次生成不会再以 HTTP 状态码失败」的分界点：它之前的余额预检与上游拒绝都还能
   * 走 402 / 502 + JSON 错误体，之后的失败只能以流内事件表达。自研链路据此决定何时写出
   * SSE 响应头——等到第一个 token 再写会让首字节白等一个上游首 token 的时延。
   */
  onStreamOpen?: () => void;
  onFirstToken?: () => void;
  onDelta?: (text: string) => void;
  onReasoningDelta?: (text: string) => void;
  /** 出字后兜底重写开始输出前：这条回复已显示的正文与思考作废，客户端应清空 */
  onReset?: () => void;
  onError?: (error: Error) => void;
  onDone?: (result: GenerationResult) => void;
}

/**
 * insufficient_balance 由上游请求发出之前的预检产生，对应 ST 链路现有的 402。
 * 预检失败与上游失败共用同一条返回通道，调用方一处 switch 收口。
 */
export type GenerationStatus =
  | 'success'
  | 'insufficient_balance'
  | 'upstream_error'
  | 'stream_interrupted';

export interface GenerationResult {
  status: GenerationStatus;
  content: string;
  generationId: string | null;
  finishReason: string | null;
  /** 实扣的幂等键。预检未通过、未发生扣费时为 null */
  chargeId: string | null;
  modelId: string | null;
  modelOpenRouterId: string;
  upstreamStatus?: number;
  /** 仅 insufficient_balance 时填充，用于构造 shared 的 InsufficientBalanceErrorResponse */
  balance?: {
    creditsRequired: number;
    creditsAvailable: number;
  };
  /**
   * 调用方绕过解析、直接拿着已过期的标准/旗舰进来时失败关闭。
   * 正常对话会在开轮前把选择改回轻量，走不到这里。
   */
  denial?: 'vip_required';
}

export interface GenerationService {
  execute(request: GenerationRequest, hooks?: GenerationHooks): Promise<GenerationResult>;
}
