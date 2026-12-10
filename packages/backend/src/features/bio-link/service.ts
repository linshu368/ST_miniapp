/**
 * 简介挂链接检测：读 Telegram 简介 → 只认带本人邀请码的我方链接 → 当天（北京日期）首次检测到挂着发星尘。
 *
 * 触发点：每天第一次打开、复制后回到 App、手动「检测一下」。今天已领过就不再问 Telegram（每天只发一次，
 * 状态必然是 linked）。其余情况按用户缓存结果：普通检测 10 分钟、强制检测 3 秒（防连点），
 * 避免多端 / 多页面同时触发把 getChat 打满。缓存只在进程内，多实例最多各问一次，可接受。
 */
import type { BioLinkConfig, BioLinkState, BioLinkStatusData } from '@miniapp/shared';
import { resolveMiniappShortName, resolveTelegramBotUsername } from '../../lib/telegram-links.js';
import { readBioLinkConfig, readInviteFreeChatDays } from './config.js';
import { bioHasOwnLink, buildBioLink } from './match.js';
import {
  ensureOwnInviteCode,
  grantDailyReward,
  readInviteRewardTotals,
  readLatestRewardDate,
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
  meta: { cached: boolean; telegramMs: number | null; telegramReason: string | null };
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
      monthly_credits: 0,
      invite_free_chat_days: 0,
      granted_credits: 0,
      invite: { invited_count: 0, free_chat_days: 0 },
      new_invite_rewards: { count: 0, free_chat_days: 0 },
      tutorial: { ios: [], android: [] },
    },
    meta: { cached: false, telegramMs: null, telegramReason: null },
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
  input: { botUsername: string; code: string; everRewarded: boolean }
): BioLinkState {
  if (read.kind !== 'ok') return read.kind;
  const linked = bioHasOwnLink(read.bio, {
    botUsername: input.botUsername,
    shortName: resolveMiniappShortName(),
    code: input.code,
  });
  if (linked) return 'linked';
  return input.everRewarded ? 'removed' : 'missing';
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
  const [botUsername, code, latestRewardDate, totals, inviteDays] = await Promise.all([
    resolveTelegramBotUsername(),
    ensureOwnInviteCode(input.userId),
    readLatestRewardDate(input.userId),
    readInviteRewardTotals(input.userId, input.since),
    readInviteFreeChatDays(),
  ]);
  if (!botUsername) throw new BioLinkUnavailableError('bot username unavailable');

  const meta: BioLinkCheckResult['meta'] = {
    cached: false,
    telegramMs: null,
    telegramReason: null,
  };
  let state: BioLinkState;
  let grantedCredits = 0;
  if (latestRewardDate === today) {
    state = 'linked';
  } else {
    const cached = cachedState(input.userId, input.force, nowMs);
    if (cached) {
      state = cached;
      meta.cached = true;
    } else {
      const started = Date.now();
      const read = await readTelegramBio(input.telegramUserId);
      meta.telegramMs = Date.now() - started;
      meta.telegramReason = read.kind === 'unknown' ? read.reason : null;
      state = classify(read, { botUsername, code, everRewarded: latestRewardDate !== null });
      rememberState(input.userId, state, nowMs);
    }
    if (state === 'linked') {
      grantedCredits = await grantDailyReward(input.userId, today, config.daily_credits);
    }
  }

  const data = buildData(config, { state, botUsername, code, grantedCredits, totals, inviteDays });
  return { data, meta };
}

function buildData(
  config: BioLinkConfig,
  input: {
    state: BioLinkState;
    botUsername: string;
    code: string;
    grantedCredits: number;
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
    monthly_credits: config.monthly_credits,
    invite_free_chat_days: input.inviteDays,
    granted_credits: input.grantedCredits,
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
