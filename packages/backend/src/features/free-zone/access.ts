/**
 * 畅聊按身份开放（纯函数）：福利期所有人；福利期外按「新人试用 / 进群福利 / 会员开通礼 / 会员每周畅聊日」。
 * 新人试用、进群福利、开通礼是一段段首尾相接的个人时段：后发的接在发放时已有的时段之后（顺延叠加），
 * 进群福利的起止在领奖时落库（freeZoneCoveredUntil 算起点），开通礼的起点在这里按开通时刻推出来。
 *
 * 时间一律按北京时间（UTC+8，无夏令时）算，直接加偏移，不引时区库。
 * 总开关 access.enabled 关着时只看福利期，结果与最初版本的栏目完全一致——这是关开关即回滚的前提。
 */
import type {
  FreeZoneAccessVia,
  FreeZoneAudience,
  FreeZoneConfig,
  FreeZoneVipWeekly,
  PublicFreeZoneAccess,
} from '@miniapp/shared';

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const WEEK_MS = 7 * DAY_MS;
const BEIJING_OFFSET_MS = 8 * HOUR_MS;
/** 试用/福利期结束多久以内还算「刚结束」，用来决定弹哪种 VIP 弹窗 */
export const RECENTLY_ENDED_MS = 7 * DAY_MS;
/** 读用户事实失败时临时放行多久（到点前端会重新拉目录） */
const DEGRADED_OPEN_MS = 30 * MINUTE_MS;

/** 进群送的畅聊（领奖记录上的起止） */
export interface CommunityFreeChatFact {
  grantedAt: string;
  startsAt: string;
  endsAt: string;
}

/** 运营手动延长的畅聊（features.free_chat_grants 一行） */
export interface ManualFreeChatFact {
  grantedAt: string;
  startsAt: string;
  endsAt: string;
}

/** 判定要用到的用户事实；读失败时调用方传 null（按开放处理，见 evaluateFreeZoneAccess） */
export interface FreeZoneAccessFacts {
  /** 注册时间 */
  createdAt: string | null;
  vipValidUntil: string | null;
  /** 最近一次开通/续费 VIP 的时间 */
  lastVipGrantAt: string | null;
  /**
   * 最近一次是临期续费（订单快照 vip_renewal）时给出送的天数：开通礼按这个天数算，
   * 且付款落在会员畅聊日里时接在畅聊日之后。普通购买或没读（缺省）都按 null。
   */
  lastVipGrantRenewal?: { freeChatDays: number } | null;
  /** 进群送的畅聊；没领、领的是旧的星尘奖励、或没读（缺省）都按没有 */
  communityFreeChat?: CommunityFreeChatFact | null;
  /** 运营手动延长的畅聊（可能多段）；没有或没读（缺省）都按没有 */
  manualFreeChat?: readonly ManualFreeChatFact[] | null;
  /** 按用户覆盖的新人试用小时数（A/B 实验用）；缺省沿用 config.access.trial_hours */
  trialHoursOverride?: number | null;
}

function effectiveTrialHours(
  access: FreeZoneConfig['access'],
  facts: FreeZoneAccessFacts | null
): number {
  const override = facts?.trialHoursOverride;
  return typeof override === 'number' &&
    Number.isInteger(override) &&
    override >= 1 &&
    override <= 720
    ? override
    : access.trial_hours;
}

export interface TimeWindow {
  startsAt: number;
  endsAt: number;
}

interface Segment extends TimeWindow {
  via: FreeZoneAccessVia;
}

export type FreeZoneAccessState =
  | { kind: 'hidden' }
  | { kind: 'not_started'; startsAt: number }
  | { kind: 'open'; via: FreeZoneAccessVia | null; endsAt: number }
  | { kind: 'vip_waiting'; startsAt: number }
  | { kind: 'vip_only'; vipDay: TimeWindow & { open: boolean } };

export interface FreeZoneAccessResult {
  state: FreeZoneAccessState;
  audience: FreeZoneAudience;
  /** 最近 7 天内刚结束的试用、进群福利或福利期（取最晚的），给 VIP 弹窗选场景 */
  recentlyEnded: { reason: 'trial' | 'welfare' | 'community'; at: number } | null;
  /** 正在新人试用期内 */
  inTrial: boolean;
  /** 正在新人试用或进群福利里（这期间不弹 VIP） */
  inFreeGrant: boolean;
  /** 新人试用结束时间；没有试用或按身份开放关着为 null（给进群弹窗判断「体验刚结束」） */
  trialEndsAt: number | null;
  vipActive: boolean;
  /** 前端写文案用；只有福利期的老配置也照样给 */
  publicAccess: PublicFreeZoneAccess;
  /** 用户事实读失败、临时放行 */
  degraded: boolean;
}

function parseTime(value: string | null | undefined): number | null {
  if (!value) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

/**
 * 包含 now 的那一次每周窗口（没有则 null），以及下一次。
 * 先找「最近一次已开始」的窗口：本周那天的开始时间若还没到，就退回上周。
 */
export function weeklyWindows(
  weekly: FreeZoneVipWeekly,
  nowMs: number
): { current: TimeWindow | null; next: TimeWindow } {
  const local = new Date(nowMs + BEIJING_OFFSET_MS);
  const isoWeekday = ((local.getUTCDay() + 6) % 7) + 1;
  const todayMidnight =
    Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()) - BEIJING_OFFSET_MS;
  const daysBack = (isoWeekday - weekly.weekday + 7) % 7;
  let startsAt = todayMidnight - daysBack * DAY_MS + weekly.start_minute * MINUTE_MS;
  if (startsAt > nowMs) startsAt -= WEEK_MS;
  const duration = weekly.duration_minutes * MINUTE_MS;
  const current = nowMs < startsAt + duration ? { startsAt, endsAt: startsAt + duration } : null;
  const nextStart = startsAt + WEEK_MS;
  return { current, next: { startsAt: nextStart, endsAt: nextStart + duration } };
}

/** 从 fromMs 起，各时段首尾相接能一直开放到哪；fromMs 不在任何时段里返回 null。 */
export function coveredUntil(segments: readonly TimeWindow[], fromMs: number): number | null {
  const ordered = segments
    .filter((segment) => segment.endsAt > fromMs)
    .sort((a, b) => a.startsAt - b.startsAt);
  let cursor = fromMs;
  let reached: number | null = null;
  for (const segment of ordered) {
    if (segment.startsAt > cursor) break;
    if (segment.endsAt > cursor) {
      cursor = segment.endsAt;
      reached = cursor;
    }
  }
  return reached;
}

interface UserTimeline {
  createdAt: number | null;
  trialEnd: number | null;
  community: (TimeWindow & { grantedAt: number }) | null;
  manual: Array<TimeWindow & { grantedAt: number }>;
  vipUntil: number | null;
  vipActive: boolean;
}

function readTimeline(
  access: FreeZoneConfig['access'],
  facts: FreeZoneAccessFacts | null,
  nowMs: number
): UserTimeline {
  const vipUntil = parseTime(facts?.vipValidUntil);
  const createdAt = parseTime(facts?.createdAt);
  const trialSince = parseTime(access.trial_since);
  const trialEligible = createdAt !== null && trialSince !== null && createdAt >= trialSince;
  const raw = facts?.communityFreeChat;
  const community = raw
    ? {
        grantedAt: parseTime(raw.grantedAt),
        startsAt: parseTime(raw.startsAt),
        endsAt: parseTime(raw.endsAt),
      }
    : null;
  const trialHours = effectiveTrialHours(access, facts);
  const manual = (facts?.manualFreeChat ?? []).flatMap((item) => {
    const grantedAt = parseTime(item.grantedAt);
    const startsAt = parseTime(item.startsAt);
    const endsAt = parseTime(item.endsAt);
    return grantedAt !== null && startsAt !== null && endsAt !== null && endsAt > startsAt
      ? [{ grantedAt, startsAt, endsAt }]
      : [];
  });
  return {
    createdAt,
    manual,
    trialEnd: trialEligible ? createdAt + trialHours * HOUR_MS : null,
    community:
      community &&
      community.grantedAt !== null &&
      community.startsAt !== null &&
      community.endsAt !== null &&
      community.endsAt > community.startsAt
        ? {
            grantedAt: community.grantedAt,
            startsAt: community.startsAt,
            endsAt: community.endsAt,
          }
        : null,
    vipUntil,
    vipActive: vipUntil !== null && vipUntil > nowMs,
  };
}

/**
 * 开通礼：从开通时刻起，若开通时还在新人试用里、或之前领的进群福利还没用完，就接在它们后面（顺延），
 * 长 vip_welcome_days 天，不超过会员到期。续费只看最近一次开通（与原规则一致）。
 * 临期续费（2026-12-18）：天数取订单快照；付款时刻落在那一周的会员畅聊日里，就接在畅聊日结束之后，
 * 这样「畅聊日 + 送的天数 + 下一次畅聊日」首尾相接。畅聊日按付款时刻取（不是按 now），
 * 否则付款当天过去后开通礼会退回付款时刻起算。
 */
function welcomeWindow(
  access: FreeZoneConfig['access'],
  timeline: UserTimeline,
  grant: { at: number | null; renewal: { freeChatDays: number } | null },
  nowMs: number
): TimeWindow | null {
  const grantAt = grant.at;
  const days = grant.renewal ? grant.renewal.freeChatDays : access.vip_welcome_days;
  if (grantAt === null || days <= 0 || grantAt > nowMs) return null;
  if (timeline.vipUntil === null) return null;
  const earlier: TimeWindow[] = [];
  if (grant.renewal) {
    const grantWeekly = weeklyWindows(access.vip_weekly, grantAt).current;
    if (grantWeekly) earlier.push(grantWeekly);
  }
  if (timeline.createdAt !== null && timeline.trialEnd !== null) {
    earlier.push({ startsAt: timeline.createdAt, endsAt: timeline.trialEnd });
  }
  if (timeline.community && timeline.community.grantedAt <= grantAt) {
    earlier.push(timeline.community);
  }
  earlier.push(...timeline.manual.filter((window) => window.grantedAt <= grantAt));
  const startsAt = coveredUntil(earlier, grantAt) ?? grantAt;
  const endsAt = Math.min(startsAt + days * DAY_MS, timeline.vipUntil);
  return endsAt > startsAt ? { startsAt, endsAt } : null;
}

/**
 * 这个用户的个人时段（福利期除外）：试用、进群福利、开通礼、此刻这一次与下一次会员畅聊日。
 * 下一次畅聊日只用来把首尾相接的整段算完整（开放状态的结束时间、顺延起点），不会让此刻变成开放。
 */
function personalSegments(
  access: FreeZoneConfig['access'],
  timeline: UserTimeline,
  facts: Pick<FreeZoneAccessFacts, 'lastVipGrantAt' | 'lastVipGrantRenewal'> | null,
  weekly: { current: TimeWindow | null; next: TimeWindow },
  nowMs: number
): Segment[] {
  const segments: Segment[] = [];
  if (timeline.createdAt !== null && timeline.trialEnd !== null) {
    segments.push({ via: 'trial', startsAt: timeline.createdAt, endsAt: timeline.trialEnd });
  }
  if (timeline.community) {
    const { startsAt, endsAt } = timeline.community;
    segments.push({ via: 'community', startsAt, endsAt });
  }
  for (const { startsAt, endsAt } of timeline.manual) {
    segments.push({ via: 'manual', startsAt, endsAt });
  }
  if (timeline.vipActive && timeline.vipUntil !== null) {
    const welcome = welcomeWindow(
      access,
      timeline,
      { at: parseTime(facts?.lastVipGrantAt), renewal: facts?.lastVipGrantRenewal ?? null },
      nowMs
    );
    if (welcome) segments.push({ via: 'vip_welcome', ...welcome });
    for (const day of [weekly.current, weekly.next]) {
      if (!day || day.startsAt >= timeline.vipUntil) continue;
      segments.push({
        via: 'vip_weekly',
        startsAt: day.startsAt,
        endsAt: Math.min(day.endsAt, timeline.vipUntil),
      });
    }
  }
  return segments;
}

/**
 * 此刻起畅聊能首尾相接一直开放到什么时候（含福利期、已排好的进群福利与开通礼）；此刻没开放返回 null。
 * 进群奖励从这里顺延：max(这个时间, 领奖时刻) + 天数。facts 必须是真读到的（不能拿 null 降级）。
 */
export function freeZoneCoveredUntil(input: {
  config: FreeZoneConfig;
  now: Date;
  facts: FreeZoneAccessFacts;
}): number | null {
  const { config } = input;
  if (!config.enabled) return null;
  const nowMs = input.now.getTime();
  const segments: TimeWindow[] = [];
  const periodStart = parseTime(config.period?.starts_at);
  const periodEnd = parseTime(config.period?.ends_at);
  if (periodStart !== null && periodEnd !== null) {
    segments.push({ startsAt: periodStart, endsAt: periodEnd });
  }
  if (config.access.enabled) {
    const timeline = readTimeline(config.access, input.facts, nowMs);
    const weekly = weeklyWindows(config.access.vip_weekly, nowMs);
    segments.push(...personalSegments(config.access, timeline, input.facts, weekly, nowMs));
  }
  return coveredUntil(segments, nowMs);
}

export function evaluateFreeZoneAccess(input: {
  config: FreeZoneConfig;
  now: Date;
  /** null = 用户事实读失败 */
  facts: FreeZoneAccessFacts | null;
}): FreeZoneAccessResult {
  const { config } = input;
  const access = config.access;
  const nowMs = input.now.getTime();
  const periodStart = parseTime(config.period?.starts_at);
  const periodEnd = parseTime(config.period?.ends_at);
  const facts = input.facts;
  const timeline = readTimeline(access, facts, nowMs);
  const { trialEnd, community, manual, vipActive, vipUntil, createdAt } = timeline;
  const inTrial = access.enabled && trialEnd !== null && nowMs < trialEnd;
  const inCommunity =
    access.enabled && community !== null && community.startsAt <= nowMs && nowMs < community.endsAt;
  const inManual =
    access.enabled && manual.some((window) => window.startsAt <= nowMs && nowMs < window.endsAt);

  const result = (
    state: FreeZoneAccessState,
    audience: FreeZoneAudience,
    extra: Partial<Pick<FreeZoneAccessResult, 'recentlyEnded' | 'degraded'>> = {}
  ): FreeZoneAccessResult => ({
    state,
    audience,
    recentlyEnded: extra.recentlyEnded ?? null,
    inTrial,
    inFreeGrant: inTrial || inCommunity || inManual,
    trialEndsAt: config.enabled && access.enabled ? trialEnd : null,
    vipActive,
    degraded: extra.degraded ?? false,
    publicAccess: {
      via: state.kind === 'open' ? state.via : null,
      audience,
      trial_hours: effectiveTrialHours(access, facts),
      vip_welcome_days: access.vip_welcome_days,
      vip_weekly: { ...access.vip_weekly },
    },
  });

  if (!config.enabled) return result({ kind: 'hidden' }, 'everyone');
  if (periodStart !== null && periodEnd !== null && periodStart <= nowMs && nowMs < periodEnd) {
    return result({ kind: 'open', via: 'welfare', endsAt: periodEnd }, 'everyone');
  }
  if (!access.enabled) {
    return periodStart !== null && nowMs < periodStart
      ? result({ kind: 'not_started', startsAt: periodStart }, 'everyone')
      : result({ kind: 'hidden' }, 'everyone');
  }
  // 读不到用户事实：宁可多送一轮免费（每轮约几分钱），也不误扣会员的星尘。
  if (!facts) {
    return result({ kind: 'open', via: null, endsAt: nowMs + DEGRADED_OPEN_MS }, 'everyone', {
      degraded: true,
    });
  }

  const recentlyEnded = pickRecentlyEnded(
    [
      trialEnd !== null ? { reason: 'trial', at: trialEnd } : null,
      periodEnd !== null && createdAt !== null && createdAt < periodEnd
        ? { reason: 'welfare', at: periodEnd }
        : null,
      community !== null ? { reason: 'community', at: community.endsAt } : null,
    ],
    nowMs
  );

  const weekly = weeklyWindows(access.vip_weekly, nowMs);
  // 个人时段首尾相接、互不重叠；只有会员畅聊日可能和开通礼重叠，取结束较晚的那个。
  const segments = personalSegments(access, timeline, facts, weekly, nowMs);
  const open = segments.filter((segment) => segment.startsAt <= nowMs && nowMs < segment.endsAt);
  const audience: FreeZoneAudience = inTrial ? 'trial' : vipActive ? 'vip' : 'non_vip';
  const latest = open.reduce<Segment | null>(
    (best, item) => (best === null || item.endsAt > best.endsAt ? item : best),
    null
  );
  if (latest) {
    // 会员的畅聊日与开通礼首尾相接时（畅聊日里续费：畅聊日 → 送的天数 → 下一次畅聊日），
    // 结束时间取整段，页面显示真正停的时刻。试用、进群等其他时段仍按各自结束时间显示。
    const vipChain = VIP_VIAS.has(latest.via)
      ? coveredUntil(
          segments.filter((segment) => VIP_VIAS.has(segment.via)),
          nowMs
        )
      : null;
    const endsAt = Math.max(latest.endsAt, vipChain ?? latest.endsAt);
    return result({ kind: 'open', via: latest.via, endsAt }, audience, { recentlyEnded });
  }
  if (vipActive && vipUntil !== null && weekly.next.startsAt < vipUntil) {
    return result({ kind: 'vip_waiting', startsAt: weekly.next.startsAt }, audience, {
      recentlyEnded,
    });
  }
  const vipDay = weekly.current
    ? { ...weekly.current, open: true }
    : { ...weekly.next, open: false };
  return result({ kind: 'vip_only', vipDay }, audience, { recentlyEnded });
}

const VIP_VIAS: ReadonlySet<FreeZoneAccessVia> = new Set(['vip_welcome', 'vip_weekly']);

function pickRecentlyEnded(
  items: Array<{ reason: 'trial' | 'welfare' | 'community'; at: number } | null>,
  nowMs: number
): FreeZoneAccessResult['recentlyEnded'] {
  let best: FreeZoneAccessResult['recentlyEnded'] = null;
  for (const item of items) {
    if (!item || item.at > nowMs || nowMs - item.at >= RECENTLY_ENDED_MS) continue;
    if (!best || item.at > best.at) best = item;
  }
  return best;
}

/** 福利期外、开关开着时才需要读用户事实；其余情况判定结果与用户无关 */
export function needsAccessFacts(config: FreeZoneConfig, now: Date): boolean {
  if (!config.enabled || !config.access.enabled) return false;
  const start = parseTime(config.period?.starts_at);
  const end = parseTime(config.period?.ends_at);
  const nowMs = now.getTime();
  return !(start !== null && end !== null && start <= nowMs && nowMs < end);
}
