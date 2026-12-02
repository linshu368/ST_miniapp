import type { CommunityPromptContext, GrowthPromptKind, VipPromptContext } from '@miniapp/shared';
import { RECENTLY_ENDED_MS, type FreeZoneAccessResult } from '../free-zone/access.js';

/**
 * 增长弹窗规则：
 * - 进群（2026-11-13）：累计 13 轮；最多 2 次、间隔 ≥24h；领过奖、活动前成员、已在群里都不弹。
 *   2026-12-02 奖励改为免费畅聊后加一个场景：新人体验刚结束（被切到付费）→ 完成那一轮后再弹一次，
 *   每次结束只弹一次、不占 13 轮那 2 次的额度；会员不走这个场景（开通礼可能还在，「畅聊已结束」不成立）。
 * - VIP（2026-11-17 改，跟着畅聊按身份开放走）：会员期间、新人试用期内、进群畅聊期间不弹；
 *   新人试用/进群畅聊/福利期刚结束 → 完成被切到付费的那一轮后弹；会员畅聊日开放中 → 非会员打开就弹。
 *   频次：两次至少隔 min_interval_days 天，每弹满 batch_size 次停 batch_cooldown_days 天
 *   （任意 batch_cooldown_days 天内不超过 batch_size 次），参数在 free_zone_config.access.prompt。
 *   原「累计 50 轮」与「充过值只弹 1 次」不再使用；展示记录沿用 prompt='vip' 那一行。
 * 轮数门槛交给前端判断时机，服务端负责前置条件与展示上限。
 */
export const PROMPT_AT_ROUNDS: Record<'community', number> = { community: 13 };

/**
 * 后台回复一次性引导（2026-12-01）：新用户前 10 轮不打扰，之后第一次等回复超过 4 秒还没出结果时教一次（12-01 由 6 秒改 4 秒）。
 * 时机由前端判断，服务端只按 user_marks 是否教过决定给不给。
 */
export const REPLY_TOUR = { atRounds: 10, waitMs: 4_000 } as const;

const DAY_SECONDS = 24 * 60 * 60;

export interface PromptCap {
  maxShows: number;
  minIntervalSeconds: number;
}

export interface PromptState {
  shown_count: number;
  last_shown_at: string | null;
}

export interface VipPromptFrequency {
  min_interval_days: number;
  batch_size: number;
  batch_cooldown_days: number;
}

/** 数据库函数参数是 int4，上限不能超过它 */
const PG_INT_MAX = 2_147_483_647;

/** 进群的上限；VIP 的 accepted/dismissed 也用它（这两种事件不看上限） */
export function promptCap(kind: GrowthPromptKind): PromptCap {
  if (kind === 'community') return { maxShows: 2, minIntervalSeconds: DAY_SECONDS };
  return { maxShows: PG_INT_MAX, minIntervalSeconds: 0 };
}

/**
 * VIP 弹窗这一次的上限。数据库函数只认「总次数 < 上限 且 过了间隔」，
 * 所以上限传「当前次数 + 1」：既只放行一次（多设备同时弹只有一个成功），又能按批次换间隔。
 */
export function vipPromptCap(
  state: PromptState | undefined,
  frequency: VipPromptFrequency
): PromptCap {
  const shown = state?.shown_count ?? 0;
  const cooling = shown > 0 && shown % frequency.batch_size === 0;
  const days = cooling ? frequency.batch_cooldown_days : frequency.min_interval_days;
  return { maxShows: shown + 1, minIntervalSeconds: days * DAY_SECONDS };
}

export function canShowAgain(
  state: PromptState | undefined,
  cap: PromptCap,
  nowMs: number
): boolean {
  if (!state) return true;
  if (state.shown_count >= cap.maxShows) return false;
  if (!state.last_shown_at) return true;
  const last = Date.parse(state.last_shown_at);
  return !Number.isFinite(last) || nowMs - last >= cap.minIntervalSeconds * 1000;
}

/** 「刚结束」类场景：结束 7 天内、结束之后还没弹过 */
function endedAndNotShownSince(endedAt: number, state: PromptState | undefined, nowMs: number) {
  if (endedAt > nowMs || nowMs - endedAt >= RECENTLY_ENDED_MS) return false;
  const lastShown = state?.last_shown_at ? Date.parse(state.last_shown_at) : null;
  return lastShown === null || !Number.isFinite(lastShown) || lastShown < endedAt;
}

/**
 * 进群弹窗此刻的场景与上限；null 表示频次不允许。资格（未领、不在群里等）由调用方另判。
 * 体验刚结束优先：上限传「当前次数 + 1」、间隔 0，只放行这一次，不占 rounds 的 2 次。
 * access 为 null 表示畅聊按身份开放没开，只有 rounds。
 */
export function pickCommunityPromptContext(input: {
  access: FreeZoneAccessResult | null;
  state: PromptState | undefined;
  nowMs: number;
}): { context: CommunityPromptContext; cap: PromptCap } | null {
  const { access, state, nowMs } = input;
  const trialEnd = access?.trialEndsAt ?? null;
  if (
    access &&
    trialEnd !== null &&
    !access.vipActive &&
    access.state.kind !== 'open' &&
    endedAndNotShownSince(trialEnd, state, nowMs)
  ) {
    return {
      context: 'trial_ended',
      cap: { maxShows: (state?.shown_count ?? 0) + 1, minIntervalSeconds: 0 },
    };
  }
  const cap = promptCap('community');
  return canShowAgain(state, cap, nowMs) ? { context: 'rounds', cap } : null;
}

const VIP_ENDED_CONTEXT: Record<
  NonNullable<FreeZoneAccessResult['recentlyEnded']>['reason'],
  VipPromptContext
> = {
  trial: 'trial_ended',
  welfare: 'welfare_ended',
  community: 'community_ended',
};

export function isCommunityPromptEligible(input: {
  configured: boolean;
  claimed: boolean;
  excluded: boolean;
  inGroup: boolean;
}): boolean {
  return input.configured && !input.claimed && !input.excluded && !input.inGroup;
}

/**
 * VIP 弹窗此刻该用哪个场景；null 表示不弹。会员、试用期内、进群畅聊期间不弹。
 * 「刚结束」类每次结束只弹一次：结束之后已经弹过（last_shown_at 晚于结束时间）就不再用这个场景。
 */
export function pickVipPromptContext(input: {
  purchaseEnabled: boolean;
  access: FreeZoneAccessResult;
  state: PromptState | undefined;
  nowMs: number;
}): { context: VipPromptContext; afterNextRound: boolean } | null {
  const { access } = input;
  if (!input.purchaseEnabled || access.vipActive || access.inFreeGrant) return null;
  const ended = access.recentlyEnded;
  if (ended && endedAndNotShownSince(ended.at, input.state, input.nowMs)) {
    return { context: VIP_ENDED_CONTEXT[ended.reason], afterNextRound: true };
  }
  if (access.state.kind === 'vip_only' && access.state.vipDay.open) {
    return { context: 'vip_day', afterNextRound: false };
  }
  return null;
}
