/**
 * 简介挂链接服务（v2 星尘池 + 手动领取清空）：
 * - checkBioLink：读 Telegram 简介 → 只认带本人邀请码的我方链接 → 当天挂着则往星尘池进池（上限 cap_credits，不直接入钱包）；
 * - claimBioLink：校验当前仍挂着（若刚删链则拒绝领取并保留待领星尘）→ 补跑当日进池（防 00:00 跨日边界）→ 一次性清空入通用钱包。
 *
 * 缓存策略：当日已通过巡检/检测确认挂着（非 force）直接复用当日状态；其余按用户进程内缓存
 * 普通检测 10 分钟、强制检测 3 秒，unknown 不缓存。缓存只在进程内，多实例最多各问一次，可接受。
 */
import {
  resolveBioLinkCapDays,
  type BioLinkConfig,
  type BioLinkState,
  type BioLinkStatusData,
} from '@miniapp/shared';
import { resolveMiniappShortName, resolveTelegramBotUsername } from '../../lib/telegram-links.js';
import { readBioLinkConfig, readInviteFreeChatDays } from './config.js';
import { bioHasOwnLink, buildBioLink } from './match.js';
import {
  accrueDailyReward,
  claimPendingRewards,
  ensureOwnInviteCode,
  readBioLinkState,
  readInviteRewardTotals,
  readVaultSummary,
  upsertBioLinkState,
  type BioLinkStateRow,
  type BioLinkVaultSummary,
} from './repository.js';
import { readTelegramBio, type TelegramBioRead } from './telegram-bio.js';

const CACHE_MS = 10 * 60_000;
const FORCED_CACHE_MS = 3_000;
const CACHE_LIMIT = 5_000;
const BEIJING_OFFSET_MS = 8 * 3_600_000;

const stateCache = new Map<string, { state: BioLinkState; at: number }>();

export class BioLinkUnavailableError extends Error {}

export interface BioLinkCheckResult {
  data: BioLinkStatusData;
  /** 日志用 */
  meta: {
    cached: boolean;
    telegramMs: number | null;
    telegramReason: string | null;
    accruedCredits: number;
  };
}

export function beijingDate(nowMs: number): string {
  return new Date(nowMs + BEIJING_OFFSET_MS).toISOString().slice(0, 10);
}

function disabledResult(): BioLinkCheckResult {
  return {
    data: {
      enabled: false,
      state: 'unknown',
      bio_text: '',
      link: '',
      bot_username: '',
      daily_credits: 0,
      cap_days: 0,
      cap_credits: 0,
      monthly_credits: 0,
      pending_credits: 0,
      claimed_today: false,
      invite_free_chat_days: 0,
      claimed_credits: 0,
      granted_credits: 0,
      invite: { invited_count: 0, free_chat_days: 0 },
      new_invite_rewards: { count: 0, free_chat_days: 0 },
      tutorial: { ios: [], android: [] },
    },
    meta: { cached: false, telegramMs: null, telegramReason: null, accruedCredits: 0 },
  };
}

function cachedState(userId: string, force: boolean, nowMs: number): BioLinkState | null {
  const hit = stateCache.get(userId);
  if (!hit) return null;
  return nowMs - hit.at < (force ? FORCED_CACHE_MS : CACHE_MS) ? hit.state : null;
}

function rememberState(userId: string, state: BioLinkState, nowMs: number): void {
  // 'unknown' 不缓存：下次触发应该重试。
  if (state === 'unknown') return;
  if (stateCache.size >= CACHE_LIMIT) stateCache.clear();
  stateCache.set(userId, { state, at: nowMs });
}

function classify(
  read: TelegramBioRead,
  input: { botUsername: string; code: string; everLinked: boolean }
): BioLinkState {
  if (read.kind !== 'ok') return read.kind;
  const linked = bioHasOwnLink(read.bio, {
    botUsername: input.botUsername,
    shortName: resolveMiniappShortName(),
    code: input.code,
  });
  if (linked) return 'linked';
  return input.everLinked ? 'removed' : 'missing';
}

async function persistStateIfEnrolled(input: {
  userId: string;
  state: BioLinkState;
  everLinked: boolean;
  today: string;
  nowIso: string;
}): Promise<void> {
  if (input.state === 'linked') {
    await upsertBioLinkState(input.userId, 'linked', input.today, input.nowIso);
    return;
  }
  if ((input.state === 'removed' || input.state === 'unreadable') && input.everLinked) {
    await upsertBioLinkState(input.userId, input.state, input.today, input.nowIso);
  }
}

async function resolveCurrentState(input: {
  userId: string;
  telegramUserId: string;
  botUsername: string;
  code: string;
  force: boolean;
  allowDailyShortcut: boolean;
  today: string;
  nowMs: number;
  vault: BioLinkVaultSummary;
  savedState: BioLinkStateRow | null;
}): Promise<{
  state: BioLinkState;
  cached: boolean;
  telegramMs: number | null;
  telegramReason: string | null;
}> {
  const everLinked = input.vault.everRewarded || input.savedState !== null;
  if (
    input.allowDailyShortcut &&
    !input.force &&
    input.savedState?.status === 'linked' &&
    input.savedState.lastCheckedDate === input.today
  ) {
    return { state: 'linked', cached: false, telegramMs: null, telegramReason: null };
  }
  if (
    input.allowDailyShortcut &&
    !input.force &&
    (input.vault.accruedToday || input.vault.claimedToday) &&
    input.savedState?.status !== 'removed' &&
    input.savedState?.status !== 'unreadable'
  ) {
    return { state: 'linked', cached: false, telegramMs: null, telegramReason: null };
  }
  const hit = cachedState(input.userId, input.force, input.nowMs);
  if (hit) {
    return { state: hit, cached: true, telegramMs: null, telegramReason: null };
  }
  const started = Date.now();
  const read = await readTelegramBio(input.telegramUserId);
  const telegramMs = Date.now() - started;
  const telegramReason = read.kind === 'unknown' ? read.reason : null;
  const state = classify(read, {
    botUsername: input.botUsername,
    code: input.code,
    everLinked,
  });
  rememberState(input.userId, state, input.nowMs);
  await persistStateIfEnrolled({
    userId: input.userId,
    state,
    everLinked,
    today: input.today,
    nowIso: new Date(input.nowMs).toISOString(),
  });
  return { state, cached: false, telegramMs, telegramReason };
}

export async function checkBioLink(input: {
  userId: string;
  telegramUserId: string;
  force: boolean;
  since: string | null;
  nowMs?: number;
}): Promise<BioLinkCheckResult> {
  const config = await readBioLinkConfig();
  if (!config) return disabledResult();
  const nowMs = input.nowMs ?? Date.now();
  const today = beijingDate(nowMs);
  const capDays = resolveBioLinkCapDays(config);
  const capCredits = config.daily_credits * capDays;

  const [botUsername, code, vault, savedState, totals, inviteDays] = await Promise.all([
    resolveTelegramBotUsername(),
    ensureOwnInviteCode(input.userId),
    readVaultSummary(input.userId, today),
    readBioLinkState(input.userId),
    readInviteRewardTotals(input.userId, input.since),
    readInviteFreeChatDays(),
  ]);
  if (!botUsername) throw new BioLinkUnavailableError('bot username unavailable');

  const resolved = await resolveCurrentState({
    userId: input.userId,
    telegramUserId: input.telegramUserId,
    botUsername,
    code,
    force: input.force,
    allowDailyShortcut: true,
    today,
    nowMs,
    vault,
    savedState,
  });

  let pendingCredits = vault.pendingCredits;
  let accruedCredits = 0;
  if (
    resolved.state === 'linked' &&
    !vault.accruedToday &&
    !vault.claimedToday &&
    pendingCredits < capCredits
  ) {
    const accrual = await accrueDailyReward(input.userId, today, config.daily_credits, capCredits);
    pendingCredits = accrual.pendingCredits;
    accruedCredits = accrual.addedCredits;
  }

  return {
    data: buildData(config, {
      state: resolved.state,
      botUsername,
      code,
      capDays,
      capCredits,
      pendingCredits,
      claimedToday: vault.claimedToday,
      claimedCredits: 0,
      totals,
      inviteDays,
    }),
    meta: {
      cached: resolved.cached,
      telegramMs: resolved.telegramMs,
      telegramReason: resolved.telegramReason,
      accruedCredits,
    },
  };
}

/**
 * 手动点击领取清空池子：先确认此刻仍挂着（复用 10 分钟短期缓存，无缓存即实时问 Telegram），
 * 若已删链则拒绝领取并返回 removed，已攒余额保留；仍挂着则先补跑当日进池再合并入钱包。
 */
export async function claimBioLink(input: {
  userId: string;
  telegramUserId: string;
  nowMs?: number;
}): Promise<BioLinkCheckResult> {
  const config = await readBioLinkConfig();
  if (!config) return disabledResult();
  const nowMs = input.nowMs ?? Date.now();
  const today = beijingDate(nowMs);
  const capDays = resolveBioLinkCapDays(config);
  const capCredits = config.daily_credits * capDays;

  const [botUsername, code, vault, savedState, totals, inviteDays] = await Promise.all([
    resolveTelegramBotUsername(),
    ensureOwnInviteCode(input.userId),
    readVaultSummary(input.userId, today),
    readBioLinkState(input.userId),
    readInviteRewardTotals(input.userId, null),
    readInviteFreeChatDays(),
  ]);
  if (!botUsername) throw new BioLinkUnavailableError('bot username unavailable');

  // 领取前必须核验近期仍挂链（不走「今天已巡检」免检，避免白天删链还能领走）。
  const resolved = await resolveCurrentState({
    userId: input.userId,
    telegramUserId: input.telegramUserId,
    botUsername,
    code,
    force: false,
    allowDailyShortcut: false,
    today,
    nowMs,
    vault,
    savedState,
  });

  let pendingCredits = vault.pendingCredits;
  let claimedToday = vault.claimedToday;
  let claimedCredits = 0;
  let accruedCredits = 0;

  if (resolved.state === 'linked') {
    if (!vault.accruedToday && !vault.claimedToday && pendingCredits < capCredits) {
      const accrual = await accrueDailyReward(
        input.userId,
        today,
        config.daily_credits,
        capCredits
      );
      pendingCredits = accrual.pendingCredits;
      accruedCredits = accrual.addedCredits;
    }
    if (pendingCredits > 0) {
      const claimed = await claimPendingRewards(input.userId);
      if (claimed.status === 'claimed') {
        claimedCredits = claimed.claimedCredits;
        pendingCredits = 0;
        claimedToday = true;
      }
    }
  }

  return {
    data: buildData(config, {
      state: resolved.state,
      botUsername,
      code,
      capDays,
      capCredits,
      pendingCredits,
      claimedToday,
      claimedCredits,
      totals,
      inviteDays,
    }),
    meta: {
      cached: resolved.cached,
      telegramMs: resolved.telegramMs,
      telegramReason: resolved.telegramReason,
      accruedCredits,
    },
  };
}

function buildData(
  config: BioLinkConfig,
  input: {
    state: BioLinkState;
    botUsername: string;
    code: string;
    capDays: number;
    capCredits: number;
    pendingCredits: number;
    claimedToday: boolean;
    claimedCredits: number;
    totals: Awaited<ReturnType<typeof readInviteRewardTotals>>;
    inviteDays: number;
  }
): BioLinkStatusData {
  const link = buildBioLink(input.botUsername, input.code);
  return {
    enabled: true,
    state: input.state,
    bio_text: `${config.intro_text} ${link}`,
    link,
    bot_username: input.botUsername,
    daily_credits: config.daily_credits,
    cap_days: input.capDays,
    cap_credits: input.capCredits,
    monthly_credits: config.monthly_credits,
    pending_credits: input.pendingCredits,
    claimed_today: input.claimedToday,
    invite_free_chat_days: input.inviteDays,
    claimed_credits: input.claimedCredits,
    granted_credits: input.claimedCredits,
    invite: {
      invited_count: input.totals.invitedCount,
      free_chat_days: Math.floor(input.totals.freeChatHours / 24),
    },
    new_invite_rewards: {
      count: input.totals.newCount,
      free_chat_days: Math.floor(input.totals.newFreeChatHours / 24),
    },
    tutorial: { ios: [...config.tutorial.ios], android: [...config.tutorial.android] },
  };
}
