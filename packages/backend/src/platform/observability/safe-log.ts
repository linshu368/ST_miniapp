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

/** 仅由专用模块严格校验的键，禁止绕过其校验落入通用放行分支。 */
const RESERVED_KEYS = new Set([
  'business_module',
  'client_surface',
  'auth_method',
  'telegram_user_id',
  'telegramUserId',
  'user_id',
  'userId',
  'session_id',
  'sessionId',
  'character_id',
  'characterId',
  'creation_id',
  'creationId',
  'drama_id',
  'dramaId',
  'novel_id',
  'novelId',
  'video_id',
  'videoId',
  'image_conversation_id',
  'conversationId',
  'attempt_id',
  'attemptId',
  'work_id',
  'workId',
  'artifact_id',
  'artifactId',
  'message_id',
  'messageId',
  'audio_id',
  'audioId',
  'image_id',
  'imageId',
  'read_path',
  'history_page_kind',
  'failed_stage',
  'failure_kind',
  'cancel_source',
  'delivery_conflict_reason',
  'sample_rate',
  'delivery',
  'err',
  'error',
  'req',
  'res',
  'msg',
  'level',
  'time',
  'hostname',
  'module_name',
  'scenario',
  'result',
  'error_message',
]);

/** 任意词元命中即拒绝：密钥、凭证、PII、钱包余额、URL 与原始请求体。 */
const SENSITIVE_KEY_TOKENS = new Set([
  'token',
  'secret',
  'password',
  'passwd',
  'pwd',
  'apikey',
  'authorization',
  'cookie',
  'initdata',
  'signature',
  'credential',
  'credentials',
  'jwt',
  'bearer',
  'cipher',
  'ciphertext',
  'verifier',
  'email',
  'phone',
  'mobile',
  'username',
  'nickname',
  'avatar',
  'balance',
  'wallet',
  'url',
  'href',
  'uri',
  'body',
  'query',
  'headers',
  'base64',
  'buffer',
  'html',
  'markdown',
]);

/** 去分隔符全小写匹配，防止 initData / apiKey 等驼峰键被拆词后漏拦截。 */
const SENSITIVE_COMPACT_KEYS = new Set([
  'initdata',
  'apikey',
  'privatekey',
  'clientsecret',
  'signingsecret',
  'accesstoken',
  'refreshtoken',
]);

/** 聊天信息、Prompt 与模型输出正文类后缀：仅拦截非数字/布尔值，避免误伤 promptLength / contentPolicyViolationCount 等计数。 */
const CONTENT_SUFFIX_TOKENS = new Set([
  'prompt',
  'prompts',
  'message',
  'messages',
  'content',
  'contents',
  'reply',
  'replies',
  'completion',
  'completions',
  'reasoning',
  'thinking',
  'dialogue',
  'dialogues',
  'story',
  'transcript',
  'script',
  'text',
  'texts',
  'narrative',
  'summary',
  'memory',
  'payload',
  'image',
  'images',
  'audio',
  'video',
  'bytes',
]);

const MAX_DYNAMIC_STRING_LENGTH = 200;
const MAX_DYNAMIC_OBJECT_KEYS = 20;
const MAX_DYNAMIC_ARRAY_ITEMS = 10;
const UNSAFE_STRING_VALUE_RE =
  /[\r\n]|^https?:\/\/|^data:image\/|^(?:bearer\s+|sk-[a-z0-9]|eyJ[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]+)|\S+@\S+\.\S+/i;

function tokenizeKey(key: string): string[] {
  return key
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value) as unknown;
  return proto === Object.prototype || proto === null;
}

function isBlockedDynamicKey(key: string, value: unknown): boolean {
  if (RESERVED_KEYS.has(key)) return true;
  // providerHeaders 是上游脱敏响应头专用容器，内部子键仍逐个过敏感词拦截。
  if (key === 'providerHeaders' && isPlainObject(value)) return false;
  const compact = key.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (!compact || SENSITIVE_COMPACT_KEYS.has(compact)) return true;
  const tokens = tokenizeKey(key);
  if (tokens.length === 0) return true;
  if (tokens.some((token) => SENSITIVE_KEY_TOKENS.has(token))) return true;
  if (typeof value === 'number' || typeof value === 'boolean') return false;
  const first = tokens[0]!;
  const last = tokens[tokens.length - 1]!;
  if (first === 'raw' || CONTENT_SUFFIX_TOKENS.has(last)) return true;
  return false;
}

function sanitizeDynamicValue(value: unknown, depth = 0): unknown {
  if (value === null || typeof value === 'boolean') return value;
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value === 'string') {
    if (value.length > MAX_DYNAMIC_STRING_LENGTH || UNSAFE_STRING_VALUE_RE.test(value)) {
      return undefined;
    }
    return value;
  }
  if (depth >= 2) return undefined;
  if (Array.isArray(value)) {
    const items: unknown[] = [];
    for (const item of value) {
      if (items.length >= MAX_DYNAMIC_ARRAY_ITEMS) break;
      if (
        typeof item === 'string' ||
        typeof item === 'number' ||
        typeof item === 'boolean' ||
        item === null
      ) {
        const sanitized = sanitizeDynamicValue(item, depth + 1);
        if (sanitized !== undefined) items.push(sanitized);
      }
    }
    return items.length > 0 || value.length === 0 ? items : undefined;
  }
  if (isPlainObject(value)) {
    const nested: Record<string, unknown> = {};
    let count = 0;
    for (const [childKey, childValue] of Object.entries(value)) {
      if (count >= MAX_DYNAMIC_OBJECT_KEYS) break;
      if (isBlockedDynamicKey(childKey, childValue)) continue;
      const sanitized = sanitizeDynamicValue(childValue, depth + 1);
      if (sanitized !== undefined) {
        nested[childKey] = sanitized;
        count += 1;
      }
    }
    return count > 0 ? nested : undefined;
  }
  return undefined;
}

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
    else if (!isBlockedDynamicKey(key, value)) {
      const sanitized = sanitizeDynamicValue(value, 0);
      if (sanitized !== undefined) result[key] = sanitized;
    }
  }
  return result;
}
