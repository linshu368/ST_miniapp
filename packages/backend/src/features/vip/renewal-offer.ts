/**
 * VIP 临期续费优惠的唯一计算口径（2026-12-18）：下单定价、/api/vip/status、增长弹窗、
 * 消息中心提醒与 TG 私信都从这里取「此刻是否在窗口、处于哪个阶段、畅聊能连续到哪」。
 *
 * 窗口 = 到期前 VIP_RENEWAL_WINDOW_DAYS 天到到期为止；过期就是新开通（原价），没有宽限期。
 * 畅聊日 = 窗口里那一次会员每周畅聊日。在畅聊日里续费，送的畅聊接在畅聊日结束之后，
 * 再连上下一次畅聊日（与 free-zone/access.ts 的 welcomeWindow 同一规则）。
 */
import {
  VIP_RENEWAL_CONFIG_KEY,
  VIP_RENEWAL_URGENT_HOURS,
  VIP_RENEWAL_WINDOW_DAYS,
  VipRenewalConfigSchema,
  type FreeZoneConfig,
  type VipRenewalConfig,
  type VipRenewalOffer,
  type VipRenewalPhase,
} from '@miniapp/shared';

import { createLogger } from '../../lib/logger.js';
import {
  fetchRuntimeConfigEntry,
  fetchRuntimeConfigEntryStrict,
  type RuntimeConfigEntry,
} from '../../platform/runtime-config.js';
import { weeklyWindows, type TimeWindow } from '../free-zone/access.js';

const log = createLogger('vip');

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const WEEK_MS = 7 * DAY_MS;
export const RENEWAL_WINDOW_MS = VIP_RENEWAL_WINDOW_DAYS * DAY_MS;
export const RENEWAL_URGENT_MS = VIP_RENEWAL_URGENT_HOURS * HOUR_MS;

/** 月卡里续费页面要用的部分 */
export interface RenewalPlanTerms {
  price_cents: number;
  bonus_credits: number;
  bonus_main_credits?: number;
}

/** 畅聊规则里续费要用的部分；畅聊没开（总开关或按身份开放关着）时传 null */
export type RenewalFreeZoneAccess = Pick<
  FreeZoneConfig['access'],
  'vip_weekly' | 'vip_welcome_days'
> | null;

export interface RenewalSchedule {
  validUntilMs: number;
  windowStartMs: number;
  /** 窗口里的那次畅聊日（可能已经过去）；畅聊没开为 null */
  vipDay: TimeWindow | null;
}

export function inRenewalWindow(validUntilMs: number, nowMs: number): boolean {
  return (
    Number.isFinite(validUntilMs) &&
    validUntilMs - RENEWAL_WINDOW_MS <= nowMs &&
    nowMs < validUntilMs
  );
}

/** 窗口里的那次会员畅聊日：窗口开始时正在开放的那次，或之后第一次；必须在到期前开始。 */
export function renewalSchedule(
  validUntilMs: number,
  access: RenewalFreeZoneAccess
): RenewalSchedule {
  const windowStartMs = validUntilMs - RENEWAL_WINDOW_MS;
  if (!access) return { validUntilMs, windowStartMs, vipDay: null };
  const weekly = weeklyWindows(access.vip_weekly, windowStartMs);
  const candidate = weekly.current ?? weekly.next;
  return {
    validUntilMs,
    windowStartMs,
    vipDay: candidate.startsAt < validUntilMs ? candidate : null,
  };
}

/**
 * 在畅聊日 W 里续费能连续畅聊的整段：W 开始 → W 结束 + 送的天数，若能接上下一次畅聊日就延到它结束。
 */
export function renewalChain(
  vipDay: TimeWindow,
  freeChatDays: number
): TimeWindow & { days: number } {
  const welcomeEnd = vipDay.endsAt + freeChatDays * DAY_MS;
  const nextStart = vipDay.startsAt + WEEK_MS;
  const nextEnd = vipDay.endsAt + WEEK_MS;
  const endsAt = nextStart <= welcomeEnd ? Math.max(welcomeEnd, nextEnd) : welcomeEnd;
  return {
    startsAt: vipDay.startsAt,
    endsAt,
    days: Math.max(1, Math.round((endsAt - vipDay.startsAt) / DAY_MS)),
  };
}

function phaseAt(schedule: RenewalSchedule, nowMs: number): VipRenewalPhase {
  const day = schedule.vipDay;
  if (day && day.startsAt <= nowMs && nowMs < day.endsAt) return 'vip_day';
  return nowMs >= schedule.validUntilMs - RENEWAL_URGENT_MS ? 'last48' : 'open';
}

const iso = (ms: number) => new Date(ms).toISOString();

/** 不在窗口、配置关着或缺失时返回 null。 */
export function resolveVipRenewalOffer(input: {
  config: VipRenewalConfig | null;
  plan: RenewalPlanTerms;
  validUntil: string | null;
  nowMs: number;
  access: RenewalFreeZoneAccess;
}): VipRenewalOffer | null {
  const { config, plan, nowMs } = input;
  // 续费价不低于月卡价（月卡降价或配错）时没有优惠，与下单的 applyVipRenewalTerms 同一口径
  if (!config?.enabled || !input.validUntil || config.price_cents >= plan.price_cents) return null;
  const validUntilMs = Date.parse(input.validUntil);
  if (!inRenewalWindow(validUntilMs, nowMs)) return null;
  const schedule = renewalSchedule(validUntilMs, input.access);
  // 畅聊日已经过去就不再提「连续 N 天」
  const vipDay = schedule.vipDay && schedule.vipDay.endsAt > nowMs ? schedule.vipDay : null;
  const chain = vipDay ? renewalChain(vipDay, config.free_chat_days) : null;
  return {
    ends_at: iso(validUntilMs),
    phase: phaseAt(schedule, nowMs),
    price_cents: config.price_cents,
    original_price_cents: plan.price_cents,
    saved_credits: plan.price_cents - config.price_cents,
    bonus_credits: plan.bonus_credits + (plan.bonus_main_credits ?? 0),
    free_chat_days: config.free_chat_days,
    normal_free_chat_days: input.access?.vip_welcome_days ?? 0,
    vip_day: vipDay ? { starts_at: iso(vipDay.startsAt), ends_at: iso(vipDay.endsAt) } : null,
    chain: chain
      ? { starts_at: iso(chain.startsAt), ends_at: iso(chain.endsAt), days: chain.days }
      : null,
  };
}

let warnedVersion: number | null | undefined;

/** 解析已发布配置；缺失或无效都按关闭（null），无效时每个版本只告警一次。 */
export function parseVipRenewalConfig(entry: RuntimeConfigEntry | null): VipRenewalConfig | null {
  if (!entry) return null;
  const parsed = VipRenewalConfigSchema.safeParse(entry.value);
  if (parsed.success) return parsed.data;
  if (warnedVersion !== entry.version) {
    warnedVersion = entry.version;
    log.sys.warn(
      { event: 'vip.renewal.config_fallback', reason: 'invalid', version: entry.version },
      'VIP 续费优惠配置无效，按关闭处理'
    );
  }
  return null;
}

/** 展示类读取：读失败按关闭（页面照旧原价）。 */
export async function readVipRenewalConfig(): Promise<VipRenewalConfig | null> {
  return parseVipRenewalConfig(await fetchRuntimeConfigEntry(VIP_RENEWAL_CONFIG_KEY));
}

/** 下单读取：读失败抛出，不能把会员该享的续费价悄悄降级成原价。 */
export async function readVipRenewalConfigStrict(): Promise<VipRenewalConfig | null> {
  return parseVipRenewalConfig(await fetchRuntimeConfigEntryStrict(VIP_RENEWAL_CONFIG_KEY));
}

/** 畅聊没开时续费不提畅聊日（福利期、总开关关、按身份开放关都算没开）。 */
export function renewalFreeZoneAccess(config: FreeZoneConfig): RenewalFreeZoneAccess {
  return config.enabled && config.access.enabled ? config.access : null;
}
