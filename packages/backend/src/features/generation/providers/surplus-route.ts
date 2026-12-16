/**
 * 一次 Surplus 调用的路由参数：折扣底线、供应商白名单 / 排序、屏蔽、路由目标与价格带。
 *
 * - 畅聊候选首发：折扣底线 + 便宜的先上（SURPLUS_PRICE_FIRST_ROUTE），不再钉住上架时的供应商；
 *   候选设了 route_objective 就按它排，价格带不变；设了 preferred_provider 就只排序、不限定；
 * - 畅聊专用兜底（free_zone_config.fallback）：优先 / 备选供应商只排序不限定，默认按速度排（latency）并放宽价格带；
 *   可设折扣底线挡住涨价的卖家，凑不到达标的就去掉底线再发一次（sendWithSurplusFloor），照样兜底。
 * - 付费档（模型目录）里的 Surplus 首发：便宜的先上，运营平台「模型供应商路由」按模型配的规则覆盖（catalogSurplusRoute）。
 * 所有 Surplus 请求永远屏蔽 SURPLUS_ALWAYS_BLOCKED_PROVIDERS（在 upstream.forwardToUpstream 统一合并）。
 */
import type {
  FreeZoneFallback,
  StoryMemoryConfig,
  SurplusRouteObjective,
  SurplusRoutingRule,
} from '@miniapp/shared';
import { createLogger } from '../../../lib/logger.js';

const log = createLogger('generation');

export interface SurplusRoute {
  /** 白名单（body provider） */
  providers?: string[];
  /** 只排序、不改可选范围（body provider_order） */
  providerOrder?: string[];
  /** 额外屏蔽（body providers_blocked），与统一屏蔽取并集 */
  blocked?: string[];
  /** X-Min-Discount；不设 = 不限折扣 */
  minDiscountPct?: number;
  /** 不设 = 统一的可靠优先（upstream 默认头） */
  objective?: SurplusRouteObjective;
  tolerancePct?: number;
}

export function surplusRouteBody(route: SurplusRoute | undefined): Record<string, unknown> {
  if (!route) return {};
  return {
    ...(route.providers?.length ? { provider: route.providers } : {}),
    ...(route.providerOrder?.length ? { provider_order: route.providerOrder } : {}),
    ...(route.blocked?.length ? { providers_blocked: route.blocked } : {}),
  };
}

export function surplusRouteHeaders(route: SurplusRoute | undefined): Record<string, string> {
  if (!route) return {};
  return {
    ...(route.minDiscountPct !== undefined
      ? { 'X-Min-Discount': String(route.minDiscountPct) }
      : {}),
    ...(route.objective ? { 'X-SI-Route-Objective': route.objective } : {}),
    ...(route.tolerancePct !== undefined
      ? { 'X-SI-Route-Tolerance-Pct': String(route.tolerancePct) }
      : {}),
  };
}

/**
 * 付费档与畅聊 Surplus 首发的默认派单：便宜的先上（用户 12-02 定）。
 * 价格带 20%：只有比最便宜的合格报价贵 20% 以内的卖家按首字快慢比，其余按便宜程度排在后面；
 * 不点名、不钉供应商——Surplus 的 provider_order 排在价格之前，点名了就会无视更便宜的卖家
 * （12-02 实测：优先 mistral 时付了 30% 档，同时 deepseek 官方 70%~85% 档在线却用不上）。
 */
export const SURPLUS_PRICE_FIRST_ROUTE = {
  objective: 'latency',
  tolerancePct: 20,
} as const satisfies SurplusRoute;

/**
 * 畅聊候选首发：折扣底线 + 便宜的先上。上架时记下的供应商只做记录、不再当白名单
 * （12-02 前钉住时，1017 钉 mistral 遇上它断供，6 小时里 87% 的首发被 404 拒单）。
 * 候选单独设了路由目标就按它排，价格带不变。设了优先供应商就只排序、不限定，底线仍先生效。
 * 屏蔽渠道和兜底读同一份：便宜但首字慢的卖家只看价格会被优先派到（12-16 mordiem 首字节 40 秒以上）。
 */
export function freeZonePrimaryRoute(freeZone: {
  minDiscountPct: number;
  routeObjective?: SurplusRouteObjective | null;
  /** 优先供应商（provider_order，只排序不限定）；空 = 不点名 */
  preferredProvider?: string | null;
  /** 畅聊配置的屏蔽渠道（providers_blocked）；空 = 只有统一屏蔽 */
  blockedProviders?: readonly string[];
}): SurplusRoute {
  return {
    ...SURPLUS_PRICE_FIRST_ROUTE,
    ...(freeZone.blockedProviders?.length ? { blocked: [...freeZone.blockedProviders] } : {}),
    minDiscountPct: freeZone.minDiscountPct,
    ...(freeZone.routeObjective ? { objective: freeZone.routeObjective } : {}),
    ...(freeZone.preferredProvider ? { providerOrder: [freeZone.preferredProvider] } : {}),
  };
}

/** 畅聊专用兜底的路由：设了折扣底线的，要用 sendWithSurplusFloor 发 */
export function freeZoneFallbackRoute(
  fallback: FreeZoneFallback,
  blockedProviders: readonly string[]
): SurplusRoute {
  const order = [fallback.preferred_provider, fallback.backup_provider].filter(
    (provider): provider is string => Boolean(provider)
  );
  return {
    ...(order.length ? { providerOrder: [...new Set(order)] } : {}),
    ...(blockedProviders.length ? { blocked: [...blockedProviders] } : {}),
    ...(fallback.min_discount_pct !== null ? { minDiscountPct: fallback.min_discount_pct } : {}),
    objective: fallback.route_objective,
    tolerancePct: fallback.price_tolerance_pct,
  };
}

/**
 * 带折扣底线、但不能因为底线而失败的调用（各处兜底、记忆栏首发）用这个发。
 * 被 Surplus 拒单（404 凑不到底线 / 503 没有卖家，都不收费）就去掉底线和点名、便宜的先上，再发一次。
 * 只重发一次；没设底线的路由原样发，不重发。首发要靠拒单把轮次让给兜底，不走这里。
 */
export async function sendWithSurplusFloor(
  route: SurplusRoute | undefined,
  send: (route: SurplusRoute | undefined) => Promise<Response>
): Promise<Response> {
  const response = await send(route);
  if (route?.minDiscountPct === undefined) return response;
  if (response.status !== 404 && response.status !== 503) return response;
  await response.body?.cancel().catch(() => undefined);
  log.sys.info(
    {
      event: 'llm.surplus_floor.relaxed',
      http_status: response.status,
      min_discount_pct: route.minDiscountPct,
    },
    'Surplus declined the discount floor; resending without it'
  );
  return send({
    ...SURPLUS_PRICE_FIRST_ROUTE,
    ...(route.blocked ? { blocked: route.blocked } : {}),
  });
}

/**
 * 长期记忆压缩的路由：写法同畅聊专用兜底（没有折扣底线、优先供应商只排序），
 * 取值来自 story_memory_config 自己的一份，改畅聊兜底不会顺带改记忆。
 */
export function storyMemoryRoute(
  config: Pick<
    StoryMemoryConfig,
    'preferred_provider' | 'pin_provider' | 'route_objective' | 'price_tolerance_pct'
  >
): SurplusRoute {
  const provider = config.preferred_provider;
  return {
    // 钉住时用白名单：关思考的参数只有部分供应商收（mistral 收到会 400）
    ...(provider
      ? config.pin_provider
        ? { providers: [provider] }
        : { providerOrder: [provider] }
      : {}),
    objective: config.route_objective,
    tolerancePct: config.price_tolerance_pct,
  };
}

/**
 * 模型目录付费档里的 Surplus 首发：默认便宜的先上（SURPLUS_PRICE_FIRST_ROUTE），
 * 运营平台「模型供应商路由」的 Surplus 规则（按模型）里填了的项覆盖默认；没规则也按默认发。
 */
export function catalogSurplusRoute(rule: SurplusRoutingRule | null): SurplusRoute {
  if (!rule) return { ...SURPLUS_PRICE_FIRST_ROUTE };
  return {
    ...SURPLUS_PRICE_FIRST_ROUTE,
    ...(rule.allowed_providers.length ? { providers: [...rule.allowed_providers] } : {}),
    ...(rule.preferred_providers.length ? { providerOrder: [...rule.preferred_providers] } : {}),
    ...(rule.blocked_providers.length ? { blocked: [...rule.blocked_providers] } : {}),
    ...(rule.min_discount_pct !== null ? { minDiscountPct: rule.min_discount_pct } : {}),
    ...(rule.route_objective ? { objective: rule.route_objective } : {}),
    ...(rule.price_tolerance_pct !== null ? { tolerancePct: rule.price_tolerance_pct } : {}),
  };
}

/** 思考参数按哪家供应商的规矩发：白名单钉住的那家，否则优先的那家 */
export function surplusRouteProvider(route: SurplusRoute | undefined): string | undefined {
  return route?.providers?.[0] ?? route?.providerOrder?.[0];
}
