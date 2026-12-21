/**
 * VIP 临期续费 TG 私信（2026-12-18）：每个会员周期最多 3 条，同一个北京日期最多 1 条，到期后不发。
 *
 * 三个时间点：窗口开启（到期前 7 天）、窗口里的畅聊日开始、最后 48 小时。畅聊日和另外两条落在
 * 同一个北京日期时只发畅聊日那条（它最能讲清「连续 8 天」）。每轮只发此刻最近一个已到点、还没发过的；
 * 错过的旧时间点不补发。00:30–08:30 不发，到点的顺延到 08:30 之后。
 *
 * 只发给有数字 tg_id 且允许 Bot 私信的人。先在 features.vip_renewal_dm_deliveries 用主键占坑再发，
 * 多副本下同一条只发一次；sendMessage 不幂等，5 秒超时、不重试；403 回写不可达。
 */
import type { FastifyBaseLogger } from 'fastify';
import type { VipRenewalOffer } from '@miniapp/shared';

import { prisma } from '../../lib/db.js';
import { config } from '../../platform/config.js';
import { readVipStrategy } from '../../platform/vip-strategy.js';
import { fetchFreeZoneConfig } from '../free-zone/config.js';
import { markTelegramPmForbidden } from '../growth/pm-permission.js';
import {
  createTelegramDmSender,
  isInQuietHoursCn,
  miniappWebAppUrl,
  type TelegramDmSender,
  type TelegramSendResult,
} from '../growth/telegram-dm.js';
import { renewalDmCopy, type RenewalDmKind } from './renewal-copy.js';
import {
  RENEWAL_URGENT_MS,
  RENEWAL_WINDOW_MS,
  readVipRenewalConfigStrict,
  renewalFreeZoneAccess,
  renewalSchedule,
  resolveVipRenewalOffer,
  type RenewalFreeZoneAccess,
  type RenewalPlanTerms,
} from './renewal-offer.js';

const BEIJING_OFFSET_MS = 8 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_CANDIDATES = 200;
const MAX_SENDS_PER_RUN = 50;

const sendDefault = createTelegramDmSender('vip.renewal_dm.telegram', 'vip');

const beijingDay = (ms: number) => Math.floor((ms + BEIJING_OFFSET_MS) / DAY_MS);

export interface RenewalDmPlanInput {
  validUntilMs: number;
  /** 窗口里那次畅聊日的开始；没有（畅聊没开或到期前没有）为 null */
  vipDayStartMs: number | null;
  nowMs: number;
  /** 这个会员周期已经占过坑的类型 */
  claimedKinds: readonly RenewalDmKind[];
  /** 这个会员周期最近一次占坑时间 */
  lastClaimedAtMs: number | null;
}

/** 此刻该发哪一条；不该发返回 null。纯函数，不看免打扰（由批次统一判断）。 */
export function planRenewalDm(input: RenewalDmPlanInput): RenewalDmKind | null {
  const { validUntilMs, nowMs } = input;
  if (!(nowMs < validUntilMs)) return null;
  const openAt = validUntilMs - RENEWAL_WINDOW_MS;
  const vipDayAt =
    input.vipDayStartMs !== null && input.vipDayStartMs < validUntilMs
      ? Math.max(input.vipDayStartMs, openAt)
      : null;
  const lastAt = validUntilMs - RENEWAL_URGENT_MS;
  const points: Array<{ kind: RenewalDmKind; at: number }> = [];
  if (vipDayAt === null || beijingDay(vipDayAt) !== beijingDay(openAt)) {
    points.push({ kind: 'renewal_open', at: openAt });
  }
  if (vipDayAt !== null) points.push({ kind: 'vip_day', at: vipDayAt });
  if (vipDayAt === null || beijingDay(vipDayAt) !== beijingDay(lastAt)) {
    points.push({ kind: 'last48', at: lastAt });
  }
  const due = points.filter((point) => point.at <= nowMs).sort((a, b) => b.at - a.at)[0];
  if (!due || input.claimedKinds.includes(due.kind)) return null;
  // 兜底：顺延或多副本错峰时，同一个北京日期已经发过就留到明天
  if (input.lastClaimedAtMs !== null && beijingDay(input.lastClaimedAtMs) === beijingDay(nowMs)) {
    return null;
  }
  return due.kind;
}

export interface RenewalDmCandidate {
  user_id: string;
  tg_id: string;
  /** UTC ISO，保留微秒；原样回传给占坑语句，主键按数据库里的值比对 */
  valid_until: string;
  claimed_kinds: string[] | null;
  last_claimed_at: string | null;
}

async function queryCandidates(limit: number): Promise<RenewalDmCandidate[]> {
  return prisma.$transaction(
    async (tx) => {
      await tx.$executeRaw`SET LOCAL statement_timeout = '5s'`;
      return tx.$queryRaw<RenewalDmCandidate[]>`
        SELECT
          m.user_id::text AS user_id,
          u.tg_id,
          to_char(m.valid_until AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS valid_until,
          d.kinds AS claimed_kinds,
          to_char(d.last_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS last_claimed_at
        FROM billing.vip_memberships m
        JOIN app_core.users u ON u.id = m.user_id
        JOIN features.bot_pm_permissions p
          ON p.user_id = m.user_id
         AND p.allows_write_to_pm = true
        LEFT JOIN LATERAL (
          SELECT array_agg(x.kind) AS kinds, max(x.created_at) AS last_at
          FROM features.vip_renewal_dm_deliveries x
          WHERE x.user_id = m.user_id
            AND x.valid_until = m.valid_until
        ) d ON true
        WHERE m.valid_until > now()
          AND m.valid_until <= now() + interval '168 hours'
          AND u.tg_id ~ '^[0-9]+$'
        ORDER BY m.valid_until ASC
        LIMIT ${limit}
      `;
    },
    { maxWait: 2_000, timeout: 8_000 }
  );
}

async function claimDelivery(input: {
  userId: string;
  validUntil: string;
  kind: RenewalDmKind;
}): Promise<boolean> {
  const rows = await prisma.$queryRaw<Array<{ kind: string }>>`
    INSERT INTO features.vip_renewal_dm_deliveries (user_id, valid_until, kind, status)
    VALUES (${input.userId}::uuid, ${input.validUntil}::timestamptz, ${input.kind}, 'pending')
    ON CONFLICT (user_id, valid_until, kind) DO NOTHING
    RETURNING kind
  `;
  return rows.length > 0;
}

const DELIVERY_STATUS: Record<TelegramSendResult['status'], 'sent' | 'forbidden' | 'failed'> = {
  sent: 'sent',
  forbidden_403: 'forbidden',
  chat_not_found: 'failed',
  error: 'failed',
};

async function finalizeDelivery(input: {
  userId: string;
  validUntil: string;
  kind: RenewalDmKind;
  result: TelegramSendResult;
}): Promise<void> {
  const status = DELIVERY_STATUS[input.result.status];
  await prisma.$executeRaw`
    UPDATE features.vip_renewal_dm_deliveries
    SET status = ${status},
        telegram_message_id = ${input.result.messageId},
        error_detail = ${input.result.errorDetail},
        sent_at = CASE WHEN ${status} = 'sent' THEN now() ELSE NULL END
    WHERE user_id = ${input.userId}::uuid
      AND valid_until = ${input.validUntil}::timestamptz
      AND kind = ${input.kind}
  `;
}

interface OfferContext {
  config: Awaited<ReturnType<typeof readVipRenewalConfigStrict>>;
  plan: RenewalPlanTerms;
  access: RenewalFreeZoneAccess;
}

/** 配置严格读：读失败让整轮失败（下一轮再来），不用错的数字发私信。 */
async function readOfferContext(): Promise<OfferContext> {
  const [renewal, strategy, freeZone] = await Promise.all([
    readVipRenewalConfigStrict(),
    readVipStrategy(),
    fetchFreeZoneConfig(),
  ]);
  return { config: renewal, plan: strategy.plans.month, access: renewalFreeZoneAccess(freeZone) };
}

export interface VipRenewalDmBatchSummary {
  skipped_reason: 'no_bot_token' | 'quiet_hours' | 'disabled' | null;
  candidates: number;
  sent: number;
  forbidden_403: number;
  failed: number;
  duration_ms: number;
}

export interface VipRenewalDmDeps {
  now?: () => Date;
  botToken?: string;
  frontendUrl?: string;
  readContext?: () => Promise<OfferContext>;
  queryCandidates?: typeof queryCandidates;
  claim?: typeof claimDelivery;
  send?: TelegramDmSender;
  finalize?: typeof finalizeDelivery;
  markForbidden?: typeof markTelegramPmForbidden;
}

interface PlannedDm {
  candidate: RenewalDmCandidate;
  kind: RenewalDmKind;
  offer: VipRenewalOffer;
}

/** 算出这个人此刻要发的那条；畅聊日那条必须此刻正在畅聊日里（过了就不发过时的「今天是畅聊日」）。 */
export function planCandidate(
  candidate: RenewalDmCandidate,
  context: OfferContext,
  nowMs: number
): PlannedDm | null {
  const validUntilMs = Date.parse(candidate.valid_until);
  if (!Number.isFinite(validUntilMs)) return null;
  const offer = resolveVipRenewalOffer({ ...context, validUntil: candidate.valid_until, nowMs });
  if (!offer) return null;
  const vipDay = renewalSchedule(validUntilMs, context.access).vipDay;
  const lastClaimedAtMs = candidate.last_claimed_at ? Date.parse(candidate.last_claimed_at) : null;
  const kind = planRenewalDm({
    validUntilMs,
    vipDayStartMs: vipDay?.startsAt ?? null,
    nowMs,
    claimedKinds: (candidate.claimed_kinds ?? []) as RenewalDmKind[],
    lastClaimedAtMs: Number.isFinite(lastClaimedAtMs) ? lastClaimedAtMs : null,
  });
  if (!kind) return null;
  if (kind === 'vip_day' && (offer.phase !== 'vip_day' || !offer.chain)) return null;
  return { candidate, kind, offer };
}

async function deliver(
  planned: PlannedDm,
  summary: VipRenewalDmBatchSummary,
  log: FastifyBaseLogger,
  deps: Required<Pick<VipRenewalDmDeps, 'claim' | 'send' | 'finalize' | 'markForbidden'>> & {
    webAppUrl: string | null;
  }
): Promise<void> {
  const { candidate, kind, offer } = planned;
  const key = { userId: candidate.user_id, validUntil: candidate.valid_until, kind };
  if (!(await deps.claim(key))) return;
  const copy = renewalDmCopy(kind, offer);
  const result = await deps.send(candidate.tg_id, {
    text: copy.text,
    buttonText: copy.buttonText,
    webAppUrl: deps.webAppUrl,
  });
  await deps.finalize({ ...key, result });
  if (result.status === 'sent') {
    summary.sent += 1;
    return;
  }
  if (result.status === 'forbidden_403') {
    summary.forbidden_403 += 1;
    await deps.markForbidden(candidate.user_id).catch((err: unknown) => {
      log.warn(
        { err, event: 'vip.renewal_dm.mark_forbidden_failed', userId: candidate.user_id },
        'VIP 续费私信回写不可达失败'
      );
    });
    return;
  }
  summary.failed += 1;
  log.warn(
    {
      event: 'vip.renewal_dm.send_failed',
      userId: candidate.user_id,
      kind,
      status: result.status,
      errorCode: result.errorCode,
    },
    'VIP 续费私信发送失败'
  );
}

export async function runVipRenewalDmBatch(
  log: FastifyBaseLogger,
  deps: VipRenewalDmDeps = {}
): Promise<VipRenewalDmBatchSummary> {
  const started = Date.now();
  const summary: VipRenewalDmBatchSummary = {
    skipped_reason: null,
    candidates: 0,
    sent: 0,
    forbidden_403: 0,
    failed: 0,
    duration_ms: 0,
  };
  const finish = (skipped: VipRenewalDmBatchSummary['skipped_reason']) => {
    summary.skipped_reason = skipped;
    summary.duration_ms = Date.now() - started;
    if (summary.candidates > 0) {
      log.info({ event: 'vip.renewal_dm.batch_finished', ...summary }, 'VIP 续费私信批次结束');
    }
    return summary;
  };

  if (!(deps.botToken ?? config.telegramBotToken)) return finish('no_bot_token');
  const now = (deps.now ?? (() => new Date()))();
  if (isInQuietHoursCn(now)) return finish('quiet_hours');
  const context = await (deps.readContext ?? readOfferContext)();
  if (!context.config?.enabled) return finish('disabled');

  const candidates = await (deps.queryCandidates ?? queryCandidates)(MAX_CANDIDATES);
  summary.candidates = candidates.length;
  const planned = candidates
    .map((candidate) => planCandidate(candidate, context, now.getTime()))
    .filter((item): item is PlannedDm => item !== null)
    .slice(0, MAX_SENDS_PER_RUN);

  const runner = {
    claim: deps.claim ?? claimDelivery,
    send: deps.send ?? sendDefault,
    finalize: deps.finalize ?? finalizeDelivery,
    markForbidden: deps.markForbidden ?? markTelegramPmForbidden,
    webAppUrl: miniappWebAppUrl(deps.frontendUrl ?? config.frontendUrl, '/vip'),
  };
  for (const item of planned) {
    // 单人失败（占坑/回写出错）不拖累其他人；已占坑的不会重发
    await deliver(item, summary, log, runner).catch((err: unknown) => {
      summary.failed += 1;
      log.warn(
        {
          err,
          event: 'vip.renewal_dm.send_failed',
          userId: item.candidate.user_id,
          kind: item.kind,
        },
        'VIP 续费私信处理失败'
      );
    });
  }
  return finish(null);
}
