import type { FastifyBaseLogger } from 'fastify';
import type {
  ClaimFeedbackShownData,
  ClaimFeedbackShownRequest,
  ClientSurface,
  FeedbackCampaignPrompt,
  RespondFeedbackCampaignsData,
  RespondFeedbackCampaignsRequest,
} from '@miniapp/shared';
import {
  claimFeedbackCampaignsShownDb,
  fetchPendingFeedbackCampaigns,
  respondFeedbackCampaignsDb,
} from './repository.js';

const PENDING_QUERY_TIMEOUT_MS = 800;

export class FeedbackUserError extends Error {
  constructor(
    readonly statusCode: 400 | 503,
    readonly code: 'BAD_REQUEST' | 'SERVICE_UNAVAILABLE',
    message: string,
    options?: { cause?: unknown }
  ) {
    super(message, options);
    this.name = 'FeedbackUserError';
  }
}

function isAbortError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const name = 'name' in err ? String(err.name) : '';
  return name === 'AbortError' || name === 'TimeoutError';
}

function dbErrorCode(err: unknown): string | undefined {
  if (!err || typeof err !== 'object') return undefined;
  if ('code' in err && typeof err.code === 'string') return err.code;
  return undefined;
}

/**
 * 并入 GET /api/notifications/entry-digest 的待弹问卷查询：
 * 独立 800ms 超时与独立降级，失败时返回空数组并记录 warn，绝不拖慢或破坏原有回访公告摘要。
 */
export async function fetchEntryFeedbackCampaigns(
  userId: string,
  surface: ClientSurface,
  log: FastifyBaseLogger
): Promise<FeedbackCampaignPrompt[]> {
  const started = performance.now();
  try {
    return await fetchPendingFeedbackCampaigns(
      userId,
      surface,
      AbortSignal.timeout(PENDING_QUERY_TIMEOUT_MS)
    );
  } catch (err) {
    const durationMs = Math.round(performance.now() - started);
    const reason = isAbortError(err) ? 'timeout' : 'error';
    log.warn(
      {
        err,
        event: 'feedback_campaign.pending_degraded',
        operation: 'feedback_campaign.pending_query',
        outcome: reason === 'timeout' ? 'timed_out' : 'degraded',
        reason,
        duration_ms: durationMs,
      },
      '回访摘要待弹问卷查询降级为空'
    );
    return [];
  }
}

export async function claimFeedbackShownService(
  userId: string,
  input: ClaimFeedbackShownRequest,
  log: FastifyBaseLogger
): Promise<ClaimFeedbackShownData> {
  const started = performance.now();
  try {
    const claimedIds = await claimFeedbackCampaignsShownDb(
      userId,
      input.surface,
      input.campaign_ids
    );
    log.info(
      {
        event: 'feedback_campaign.operation',
        operation: 'feedback_campaign.request',
        action: 'shown',
        surface: input.surface,
        count: input.campaign_ids.length,
        claimed_count: claimedIds.length,
        outcome: claimedIds.length > 0 ? 'succeeded' : 'skipped',
        duration_ms: Math.round(performance.now() - started),
      },
      '定向问卷认领展示'
    );
    return { claimed_ids: claimedIds };
  } catch (err) {
    log.error(
      {
        err,
        event: 'feedback_campaign.operation',
        operation: 'feedback_campaign.request',
        action: 'shown',
        surface: input.surface,
        count: input.campaign_ids.length,
        outcome: 'failed',
        duration_ms: Math.round(performance.now() - started),
        public_error_code: 'SERVICE_UNAVAILABLE',
      },
      '定向问卷认领展示失败'
    );
    throw new FeedbackUserError(503, 'SERVICE_UNAVAILABLE', '暂时无法加载问卷，请稍后再试', {
      cause: err,
    });
  }
}

export async function respondFeedbackCampaignsService(
  userId: string,
  input: RespondFeedbackCampaignsRequest,
  log: FastifyBaseLogger
): Promise<RespondFeedbackCampaignsData> {
  const started = performance.now();
  try {
    const { results, totalCredits } = await respondFeedbackCampaignsDb({
      userId,
      surface: input.surface,
      answers: input.answers,
      dismissed: input.dismissed,
    });

    let submittedCount = 0;
    for (const item of results) {
      if (item.status === 'submitted') {
        submittedCount += 1;
        if (item.credits > 0 && item.ledger_id) {
          log.info(
            {
              event: 'feedback_campaign.reward_granted',
              operation: 'feedback_campaign.reward',
              outcome: 'succeeded',
              campaign_id: item.campaign_id,
              credits: item.credits,
              ledger_id: item.ledger_id,
            },
            '定向问卷奖励已发放'
          );
        }
      }
    }

    log.info(
      {
        event: 'feedback_campaign.operation',
        operation: 'feedback_campaign.request',
        action: 'respond',
        surface: input.surface,
        count: input.answers.length + input.dismissed.length,
        submitted_count: submittedCount,
        dismissed_count: input.dismissed.length,
        total_credits: totalCredits,
        outcome: 'succeeded',
        duration_ms: Math.round(performance.now() - started),
      },
      '定向问卷提交/关闭处理完成'
    );

    return {
      results: results.map(({ campaign_id, status, credits }) => ({
        campaign_id,
        status,
        credits,
      })),
      total_credits: totalCredits,
    };
  } catch (err) {
    const durationMs = Math.round(performance.now() - started);
    if (dbErrorCode(err) === '22023') {
      log.info(
        {
          event: 'feedback_campaign.operation',
          operation: 'feedback_campaign.request',
          action: 'respond',
          surface: input.surface,
          count: input.answers.length + input.dismissed.length,
          outcome: 'rejected',
          duration_ms: durationMs,
          public_error_code: 'BAD_REQUEST',
        },
        '定向问卷回答字数不符合要求'
      );
      throw new FeedbackUserError(400, 'BAD_REQUEST', '回答字数不符合问卷要求，请检查后重试', {
        cause: err,
      });
    }
    log.error(
      {
        err,
        event: 'feedback_campaign.operation',
        operation: 'feedback_campaign.request',
        action: 'respond',
        surface: input.surface,
        count: input.answers.length + input.dismissed.length,
        outcome: 'failed',
        duration_ms: durationMs,
        public_error_code: 'SERVICE_UNAVAILABLE',
      },
      '定向问卷提交/关闭失败'
    );
    throw new FeedbackUserError(503, 'SERVICE_UNAVAILABLE', '提交失败，请稍后重试', { cause: err });
  }
}
