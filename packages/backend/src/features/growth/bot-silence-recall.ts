/**
 * [EXP: 2026-12-10-bot-silence-recall] 阶段 3（激活 → 沉浸）Bot 沉默召回实验。
 *
 * - 严格在触发池入组：扫描已聊 5–29 轮、沉默 ≥4h、注册未满 60h 且 allows_write_to_pm=true
 *   的 TG 新用户，对 Control 与 Treatment 同步调用 resolveExperiment 落入 experiment_assignments；
 * - 强幂等：写入 features.bot_silence_recall_deliveries (experiment_key, user_id) 主键占坑后才发送，
 *   多副本并发下每人每实验至多处理一次；
 * - sendMessage 非幂等，5s 超时不重试；收到 403 自动回写 allows_write_to_pm=false；
 * - 文案不提及免费畅聊剩余小时数，避免与 trial-72h 交叉污染。
 */
import type { FastifyBaseLogger } from 'fastify';
import {
  BotSilenceRecallExperimentParamsSchema,
  EXP_BOT_SILENCE_RECALL_20261210_KEY,
  GROWTH_EXPERIMENTS_CONFIG_KEY,
  GrowthExperimentsConfigSchema,
  type BotSilenceRecallExperimentParams,
  type ExperimentVariant,
} from '@miniapp/shared';
import { prisma } from '../../lib/db.js';
import { buildMiniappDeepLink } from '../../lib/telegram-links.js';
import { config } from '../../platform/config.js';
import { resolveExperiment, type ResolvedExperiment } from '../../platform/experiments.js';
import { clientFetch } from '../../platform/observability/fetch.js';
import { fetchRuntimeConfigEntry } from '../../platform/runtime-config.js';
import { escapeTelegramHtml } from '../community/welcome.js';
import { markTelegramPmForbidden } from './pm-permission.js';

const fetch = clientFetch('growth.bot_silence_recall.telegram', 'telegram');

const DEFAULT_MIN_ROUNDS = 5;
const DEFAULT_MAX_ROUNDS = 29;
const DEFAULT_MIN_SILENCE_HOURS = 4;
const DEFAULT_MAX_ACCOUNT_AGE_HOURS = 60;
const DEFAULT_QUIET_START_MINUTE_CN = 30; // 00:30 Asia/Shanghai
const DEFAULT_QUIET_END_MINUTE_CN = 510; // 08:30 Asia/Shanghai
const DEFAULT_MAX_SENDS_PER_RUN = 50;
const TELEGRAM_SEND_TIMEOUT_MS = 5_000;
const CHARACTER_NAME_MAX = 20;

export interface RecallCandidate {
  user_id: string;
  tg_id: string;
  character_id: string | null;
  character_name: string | null;
  rounds_at_trigger: number;
  silence_minutes: number;
}

export interface BotSilenceRecallBatchSummary {
  skipped_reason: 'disabled' | 'quiet_hours' | 'no_bot_token' | null;
  candidates: number;
  control: number;
  sent: number;
  forbidden_403: number;
  failed: number;
  duration_ms: number;
}

export type TelegramSendStatus = 'sent' | 'forbidden_403' | 'chat_not_found' | 'error';

export interface TelegramSendResult {
  status: TelegramSendStatus;
  messageId: number | null;
  errorCode: number | null;
  errorDetail: string | null;
}

export interface SilenceRecallMessagePayload {
  text: string;
  buttonText: string;
  webAppUrl: string | null;
}

export function getShanghaiMinuteOfDay(now: Date): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Shanghai',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now);
  const hour = Number(parts.find((part) => part.type === 'hour')?.value ?? 0);
  const minute = Number(parts.find((part) => part.type === 'minute')?.value ?? 0);
  return hour * 60 + minute;
}

export function isInQuietHoursCn(
  now: Date,
  startMinuteCn = DEFAULT_QUIET_START_MINUTE_CN,
  endMinuteCn = DEFAULT_QUIET_END_MINUTE_CN
): boolean {
  if (startMinuteCn === endMinuteCn) return false;
  const current = getShanghaiMinuteOfDay(now);
  if (startMinuteCn < endMinuteCn) {
    return current >= startMinuteCn && current < endMinuteCn;
  }
  return current >= startMinuteCn || current < endMinuteCn;
}

function truncateName(raw: string | null | undefined): string {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return 'TA';
  const chars = Array.from(trimmed);
  return chars.length > CHARACTER_NAME_MAX
    ? `${chars.slice(0, CHARACTER_NAME_MAX).join('')}…`
    : chars.join('');
}

export function buildSilenceRecallMessage(
  characterName: string | null,
  characterId: string | null,
  frontendUrl: string
): SilenceRecallMessagePayload {
  const displayName = truncateName(characterName);
  const safeHtmlName = escapeTelegramHtml(displayName);
  const text = `「<b>${safeHtmlName}</b>」给你发来一条消息：\n“刚才聊到一半怎么突然没声了……我还在等你呢。”`;
  const buttonText = displayName === 'TA' ? '回到刚才的对话 ›' : `继续和 ${displayName} 聊 ›`;

  let webAppUrl: string | null = null;
  if (characterId && /^https:\/\//i.test(frontendUrl.trim())) {
    const base = frontendUrl.trim().replace(/\/+$/, '');
    webAppUrl = `${base}/chat/${encodeURIComponent(characterId)}`;
  }

  return { text, buttonText, webAppUrl };
}

export function classifyTelegramSendFailure(
  httpStatus: number,
  description?: string
): Exclude<TelegramSendStatus, 'sent'> {
  if (httpStatus === 403) return 'forbidden_403';
  const lower = (description ?? '').toLowerCase();
  if (httpStatus === 400 && lower.includes('chat not found')) return 'chat_not_found';
  if (lower.includes('blocked') || lower.includes("can't initiate conversation")) {
    return 'forbidden_403';
  }
  return 'error';
}

async function sendRecallDirectMessage(
  tgId: string,
  payload: SilenceRecallMessagePayload
): Promise<TelegramSendResult> {
  const fallbackDeepLink = payload.webAppUrl ? null : await buildMiniappDeepLink('recall');
  const button = payload.webAppUrl
    ? { text: payload.buttonText, web_app: { url: payload.webAppUrl } }
    : fallbackDeepLink
      ? { text: payload.buttonText, url: fallbackDeepLink }
      : null;

  try {
    const response = await fetch(
      `https://api.telegram.org/bot${config.telegramBotToken}/sendMessage`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          chat_id: tgId,
          text: payload.text,
          parse_mode: 'HTML',
          link_preview_options: { is_disabled: true },
          ...(button ? { reply_markup: { inline_keyboard: [[button]] } } : {}),
        }),
        signal: AbortSignal.timeout(TELEGRAM_SEND_TIMEOUT_MS),
      }
    );
    const body = (await response.json().catch(() => ({}))) as {
      ok?: boolean;
      error_code?: number;
      description?: string;
      result?: { message_id?: number };
    };
    if (response.ok && body.ok) {
      return {
        status: 'sent',
        messageId: typeof body.result?.message_id === 'number' ? body.result.message_id : null,
        errorCode: null,
        errorDetail: null,
      };
    }
    const code = typeof body.error_code === 'number' ? body.error_code : response.status;
    return {
      status: classifyTelegramSendFailure(code, body.description),
      messageId: null,
      errorCode: code,
      errorDetail: (body.description ?? `HTTP ${response.status}`).slice(0, 200),
    };
  } catch (err) {
    return {
      status: 'error',
      messageId: null,
      errorCode: null,
      errorDetail: err instanceof Error ? err.message.slice(0, 200) : 'send_failed',
    };
  }
}

async function loadActiveRecallRule(): Promise<{
  eligibleSince: string;
  params: Required<BotSilenceRecallExperimentParams>;
} | null> {
  const entry = await fetchRuntimeConfigEntry(GROWTH_EXPERIMENTS_CONFIG_KEY);
  const parsed = GrowthExperimentsConfigSchema.safeParse(entry?.value);
  if (!parsed.success) return null;
  const rule = parsed.data[EXP_BOT_SILENCE_RECALL_20261210_KEY];
  if (!rule || !rule.enabled || !rule.eligible_since) return null;

  const treatmentParams = BotSilenceRecallExperimentParamsSchema.safeParse(rule.params.treatment);
  const raw = treatmentParams.success ? treatmentParams.data : {};
  return {
    eligibleSince: rule.eligible_since,
    params: {
      enabled: raw.enabled ?? true,
      min_rounds: raw.min_rounds ?? DEFAULT_MIN_ROUNDS,
      max_rounds: raw.max_rounds ?? DEFAULT_MAX_ROUNDS,
      min_silence_hours: raw.min_silence_hours ?? DEFAULT_MIN_SILENCE_HOURS,
      max_account_age_hours: raw.max_account_age_hours ?? DEFAULT_MAX_ACCOUNT_AGE_HOURS,
      quiet_start_minute_cn: raw.quiet_start_minute_cn ?? DEFAULT_QUIET_START_MINUTE_CN,
      quiet_end_minute_cn: raw.quiet_end_minute_cn ?? DEFAULT_QUIET_END_MINUTE_CN,
      max_sends_per_run: raw.max_sends_per_run ?? DEFAULT_MAX_SENDS_PER_RUN,
    },
  };
}

async function queryRecallCandidates(input: {
  experimentKey: string;
  eligibleSince: string;
  minRounds: number;
  maxRounds: number;
  minSilenceHours: number;
  maxAccountAgeHours: number;
  limit: number;
}): Promise<RecallCandidate[]> {
  return prisma.$transaction(
    async (tx) => {
      await tx.$executeRaw`SET LOCAL statement_timeout = '5s'`;
      return tx.$queryRaw<RecallCandidate[]>`
        SELECT
          u.id::text AS user_id,
          u.tg_id,
          last_msg.character_id::text AS character_id,
          c.name AS character_name,
          stats.rounds::int AS rounds_at_trigger,
          floor(extract(epoch FROM (now() - stats.last_chat_at)) / 60)::int AS silence_minutes
        FROM app_core.users u
        JOIN features.bot_pm_permissions p
          ON p.user_id = u.id
         AND p.allows_write_to_pm = true
        JOIN LATERAL (
          SELECT
            count(*)::int AS rounds,
            max(h.created_at) AS last_chat_at
          FROM experience.chat_history h
          WHERE h.user_id = u.id
            AND h.status = 'success'
        ) stats ON true
        LEFT JOIN LATERAL (
          SELECT h.character_id
          FROM experience.chat_history h
          WHERE h.user_id = u.id
            AND h.status = 'success'
          ORDER BY h.created_at DESC
          LIMIT 1
        ) last_msg ON true
        LEFT JOIN app_core.characters c
          ON c.id = last_msg.character_id
        WHERE u.origin_surface = 'telegram'
          AND u.tg_id IS NOT NULL
          AND u.tg_id ~ '^[0-9]+$'
          AND u.created_at >= ${input.eligibleSince}::timestamptz
          AND u.created_at >= now() - (${input.maxAccountAgeHours} * interval '1 hour')
          AND stats.rounds BETWEEN ${input.minRounds} AND ${input.maxRounds}
          AND stats.last_chat_at <= now() - (${input.minSilenceHours} * interval '1 hour')
          AND NOT EXISTS (
            SELECT 1
            FROM features.bot_silence_recall_deliveries d
            WHERE d.experiment_key = ${input.experimentKey}
              AND d.user_id = u.id
          )
        ORDER BY stats.last_chat_at ASC
        LIMIT ${input.limit}
      `;
    },
    { maxWait: 2_000, timeout: 8_000 }
  );
}

async function claimDeliveryRow(input: {
  experimentKey: string;
  candidate: RecallCandidate;
  variant: ExperimentVariant;
  initialStatus: 'control_holdout' | 'pending';
}): Promise<boolean> {
  const rows = await prisma.$queryRaw<Array<{ user_id: string }>>`
    INSERT INTO features.bot_silence_recall_deliveries (
      experiment_key,
      user_id,
      variant,
      character_id,
      character_name,
      rounds_at_trigger,
      silence_minutes,
      status
    )
    VALUES (
      ${input.experimentKey},
      ${input.candidate.user_id}::uuid,
      ${input.variant},
      ${input.candidate.character_id}::uuid,
      ${input.candidate.character_name},
      ${input.candidate.rounds_at_trigger},
      ${input.candidate.silence_minutes},
      ${input.initialStatus}
    )
    ON CONFLICT (experiment_key, user_id) DO NOTHING
    RETURNING user_id::text AS user_id
  `;
  return rows.length > 0;
}

async function finalizeDeliveryRow(input: {
  experimentKey: string;
  userId: string;
  result: TelegramSendResult;
}): Promise<void> {
  await prisma.$executeRaw`
    UPDATE features.bot_silence_recall_deliveries
    SET status = ${input.result.status},
        telegram_message_id = ${input.result.messageId},
        error_code = ${input.result.errorCode},
        error_detail = ${input.result.errorDetail},
        sent_at = CASE WHEN ${input.result.status} = 'sent' THEN now() ELSE NULL END
    WHERE experiment_key = ${input.experimentKey}
      AND user_id = ${input.userId}::uuid
  `;
}

export interface BotSilenceRecallDeps {
  now?: () => Date;
  botToken?: string;
  frontendUrl?: string;
  loadRule?: typeof loadActiveRecallRule;
  queryCandidates?: typeof queryRecallCandidates;
  resolve?: (
    userId: string,
    experimentKey: string,
    schema: typeof BotSilenceRecallExperimentParamsSchema,
    options?: { persist?: boolean }
  ) => Promise<ResolvedExperiment<BotSilenceRecallExperimentParams> | null>;
  claim?: typeof claimDeliveryRow;
  send?: typeof sendRecallDirectMessage;
  finalize?: typeof finalizeDeliveryRow;
  markForbidden?: typeof markTelegramPmForbidden;
}

async function processRecallCandidate(
  candidate: RecallCandidate,
  summary: BotSilenceRecallBatchSummary,
  log: FastifyBaseLogger,
  deps: {
    resolveFn: NonNullable<BotSilenceRecallDeps['resolve']>;
    claimFn: typeof claimDeliveryRow;
    sendFn: typeof sendRecallDirectMessage;
    finalizeFn: typeof finalizeDeliveryRow;
    markForbiddenFn: typeof markTelegramPmForbidden;
    frontendUrl: string;
  }
): Promise<void> {
  const resolved = await deps.resolveFn(
    candidate.user_id,
    EXP_BOT_SILENCE_RECALL_20261210_KEY,
    BotSilenceRecallExperimentParamsSchema,
    { persist: true }
  );
  if (!resolved) return;

  const shouldSend = resolved.variant === 'treatment' && resolved.params.enabled !== false;
  const claimed = await deps.claimFn({
    experimentKey: EXP_BOT_SILENCE_RECALL_20261210_KEY,
    candidate,
    variant: resolved.variant,
    initialStatus: shouldSend ? 'pending' : 'control_holdout',
  });
  if (!claimed) return;

  if (!shouldSend) {
    summary.control += 1;
    return;
  }

  const message = buildSilenceRecallMessage(
    candidate.character_name,
    candidate.character_id,
    deps.frontendUrl
  );
  const result = await deps.sendFn(candidate.tg_id, message);
  await deps.finalizeFn({
    experimentKey: EXP_BOT_SILENCE_RECALL_20261210_KEY,
    userId: candidate.user_id,
    result,
  });

  if (result.status === 'sent') {
    summary.sent += 1;
  } else if (result.status === 'forbidden_403') {
    summary.forbidden_403 += 1;
    await deps.markForbiddenFn(candidate.user_id).catch((err) => {
      log.warn(
        {
          err,
          event: 'growth.bot_silence_recall.mark_forbidden_failed',
          user_id: candidate.user_id,
        },
        'failed to mark telegram pm forbidden'
      );
    });
  } else {
    summary.failed += 1;
  }
}

export async function runBotSilenceRecallBatch(
  log: FastifyBaseLogger,
  deps: BotSilenceRecallDeps = {}
): Promise<BotSilenceRecallBatchSummary> {
  const started = Date.now();
  const empty = (
    skipped_reason: BotSilenceRecallBatchSummary['skipped_reason']
  ): BotSilenceRecallBatchSummary => ({
    skipped_reason,
    candidates: 0,
    control: 0,
    sent: 0,
    forbidden_403: 0,
    failed: 0,
    duration_ms: Date.now() - started,
  });

  if (!(deps.botToken ?? config.telegramBotToken)) return empty('no_bot_token');

  const rule = await (deps.loadRule ?? loadActiveRecallRule)();
  if (!rule) return empty('disabled');

  const now = (deps.now ?? (() => new Date()))();
  if (isInQuietHoursCn(now, rule.params.quiet_start_minute_cn, rule.params.quiet_end_minute_cn)) {
    return empty('quiet_hours');
  }

  const candidates = await (deps.queryCandidates ?? queryRecallCandidates)({
    experimentKey: EXP_BOT_SILENCE_RECALL_20261210_KEY,
    eligibleSince: rule.eligibleSince,
    minRounds: rule.params.min_rounds,
    maxRounds: rule.params.max_rounds,
    minSilenceHours: rule.params.min_silence_hours,
    maxAccountAgeHours: rule.params.max_account_age_hours,
    limit: rule.params.max_sends_per_run,
  });

  const summary: BotSilenceRecallBatchSummary = {
    skipped_reason: null,
    candidates: candidates.length,
    control: 0,
    sent: 0,
    forbidden_403: 0,
    failed: 0,
    duration_ms: 0,
  };

  const runnerDeps = {
    resolveFn: deps.resolve ?? resolveExperiment,
    claimFn: deps.claim ?? claimDeliveryRow,
    sendFn: deps.send ?? sendRecallDirectMessage,
    finalizeFn: deps.finalize ?? finalizeDeliveryRow,
    markForbiddenFn: deps.markForbidden ?? markTelegramPmForbidden,
    frontendUrl: deps.frontendUrl ?? config.frontendUrl,
  };

  for (const candidate of candidates) {
    await processRecallCandidate(candidate, summary, log, runnerDeps);
  }

  summary.duration_ms = Date.now() - started;
  if (summary.candidates > 0) {
    log.info(
      { event: 'growth.bot_silence_recall.batch_done', ...summary },
      'bot silence recall batch completed'
    );
  }
  return summary;
}
