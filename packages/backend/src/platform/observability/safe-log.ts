import { safeError, safeName } from './events.js';
import { chatDiagnosticFields } from './chat-fields.js';
import { safeBusinessFields, withoutBusinessIds } from './business-context.js';
import {
  DramaTimingReportSchema,
  dramaTimingLogFields,
} from '@miniapp/shared/src/api/drama-timing';
import { DramaDeliverySchema } from '@miniapp/shared/src/api/drama';

const VALIDATED_DRAMA = Symbol('validatedDramaTiming');

/** Preserve the existing, schema-checked performance report instead of discarding its diagnostics. */
export function validatedDramaLog(report: unknown) {
  const fields = dramaTimingLogFields(DramaTimingReportSchema.parse(report));
  return { ...fields, [VALIDATED_DRAMA]: fields };
}

const TEXT_FIELDS = new Set([
  'event',
  'module',
  'kind',
  'operation',
  'outcome',
  'stage',
  'provider',
  'resource',
  'error_code',
  'errorCode',
  'source',
  'sign_cache',
  'manifest_cache',
  'error_stage',
  'service',
  'event_name',
  'public_error_code',
  // 小说付费墙：阅读权限（free / trial / vip / unlocked）、出错的配置 key
  'access',
  'config_key',
  'code',
  'errorClass',
  'eventKind',
  'job',
  'reason',
  'method',
  'route',
  'status',
  'trigger',
  'action',
  'model',
  'modelId',
  'paymentType',
  'productType',
  'reqId',
  'request_id',
  'requestId',
  'trace_id',
  'span_id',
  'parent_span_id',
  'event_id',
  'business_key',
  'timestamp',
  'upload_request_id',
  'environment',
  'server_release',
  'experiment_user',
  'experiment_id',
  'assigned_group',
  'experiment_identity',
  'prompt_kind',
  // 后台回复一次性引导：事件发生在哪一步
  'tour_step',
  // 运营延长畅聊的起止（ISO 时间）
  'starts_at',
  'ends_at',
  // 增长弹窗：进群 / VIP 弹窗此刻的场景（rounds、trial_ended、community_ended…）
  'community_context',
  'vip_context',
  // 进群奖励：webhook 新入群 / 活动前老成员手动验证
  'claim_method',
  // 小说书库专区：free / popular
  'zone',
  'sort',
  'media',
  'mode',
  'call_scene',
  'probe_result',
  'prompt_version',
  'finish_reason',
  'native_finish_reason',
  'stream_error',
  'stream_end',
  'skip_reason',
  // 小说导入：离线批次 job_id（形如 all-direct-0004，不含书名）
  'source_key',
  'fallback_model',
  // 记忆压缩：Surplus 请求号（去 Surplus 后台查单）
  'upstream_request_id',
  // 每轮生效的剧情模式 / 叙述人称（运营配置里的 id，如 novel、first；没选为 null）
  'driveMode',
  'narrativePerson',
]);
const NUMBER_FIELDS = new Set([
  'config_version',
  'ranking_version',
  // 进群奖励送了几天畅聊
  'free_chat_days',
  // 运营手动延长畅聊的小时数
  'extend_hours',
  'pid',
  'schema_version',
  'http_status',
  'upstream_status',
  'statusCode',
  'status',
  'attempt',
  'count',
  'duration_ms',
  'job_attempt',
  'chunk_index',
  'range_start',
  'range_end',
  'target_end',
  'output_chars',
  'visible_chars',
  'added_chars',
  'reasoning_chars',
  'input_chars',
  'history_chars',
  'recent_chars',
  'old_memory_chars',
  'prompt_chars',
  'hard_max_chars',
  'validation_max_chars',
  'target_chars',
  'over_limit_chars',
  'input_tokens',
  'output_tokens',
  'max_output_tokens',
  'response_bytes',
  'max_response_bytes',
  // 记忆窗口决策：算强制截断留下的空档（窗口起点 vs 档案覆盖到的轮次）
  'fromStart',
  'toStart',
  'targetEnd',
  'coveredEndTurn',
  'totalChars',
  'removedTurns',
  'removedChars',
  // 小说：章号、正文字数、列表偏移；付费墙试读字数与解锁扣费（星尘，专项 / 通用拆分）
  'chapter_no',
  'body_chars',
  'page_offset',
  'trial_chars',
  'charged_credits',
  'main_credits',
  'bonus_credits',
]);
const BOOLEAN_FIELDS = new Set([
  'outcome_known',
  'success',
  'configured',
  'enabled',
  'acquired',
  'clientGone',
  'recorded',
  'rewarded',
  'with_button',
  'community_prompt',
  'vip_prompt',
  'reply_tour_prompt',
  // 进群畅聊是接在已有畅聊之后（顺延）发的
  'extended',
  'hasCursor',
  'hasSearch',
  'hasTag',
  'liked',
  'reset',
  'floorBinding',
  // 小说：目录刷新失败时是否沿用旧快照
  'kept_previous',
  // 使用时长上报：写入失败时这一报的总秒数
  'totalSeconds',
]);

export function safeLogAttributes(
  record: Record<string, unknown>
): Record<string, string | number | boolean> {
  // Used by Sentry beforeSendSpan and log helpers as well as the final event scrubber.
  const projected = withoutBusinessIds(safeLogRecord(record));
  const result: Record<string, string | number | boolean> = {};
  for (const [key, value] of Object.entries(projected)) {
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean')
      result[key] = value;
  }
  return result;
}

/** Legacy records are projected too: arbitrary DTO fields and interpolation are not safe logs. */
export function safeLogRecord(record: Record<string, unknown>): Record<string, unknown> {
  const validated = (record as { [VALIDATED_DRAMA]?: ReturnType<typeof dramaTimingLogFields> })[
    VALIDATED_DRAMA
  ];
  const result: Record<string, unknown> = { ...validated, ...safeBusinessFields(record) };
  Object.assign(result, chatDiagnosticFields(record));
  for (const [key, value] of Object.entries(record)) {
    if (TEXT_FIELDS.has(key) && typeof value === 'string') result[key] = safeName(value);
    else if (
      (NUMBER_FIELDS.has(key) || /(?:Count|Ms|_ms|_count)$/.test(key)) &&
      typeof value === 'number' &&
      Number.isFinite(value)
    )
      result[key] = value;
    else if (BOOLEAN_FIELDS.has(key) && typeof value === 'boolean') result[key] = value;
    else if (key === 'delivery' && record.event === 'drama.request_timing') {
      const parsed = DramaDeliverySchema.safeParse(value);
      if (parsed.success) result.delivery = parsed.data;
    } else if (key === 'err')
      result.err = value; // Pino's err serializer owns this boundary.
    else if (key === 'error' && value && typeof value === 'object') {
      // Re-project foundation errors without discarding their bounded cause/code chain.
      result.error = safeError(value);
    } else if (key === 'req' && value && typeof value === 'object') {
      const req = value as { method?: unknown; id?: unknown; url?: unknown };
      result.req = {
        method: safeName(req.method),
        id: safeName(req.id),
        url: typeof req.url === 'string' ? safeName(req.url.split('?')[0]) : undefined,
      };
    } else if (key === 'res' && value && typeof value === 'object') {
      const status = (value as { statusCode?: unknown }).statusCode;
      result.res = { statusCode: typeof status === 'number' ? status : undefined };
    } else if ((key === 'http_status' || key === 'upstream_status') && value === null)
      result[key] = null;
  }
  return result;
}
