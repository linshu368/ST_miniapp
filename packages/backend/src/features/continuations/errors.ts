/**
 * 续章、文风偏好多套、人设存库的业务错误：数据库函数用 SQLSTATE + HINT 表达，这里翻成 shared 的错误码和 HTTP 状态。
 * 认不出的错误原样抛出，由路由按 503/500 处理——把数据库故障吞成 4xx 会让真故障看起来像用户操作问题。
 */
import type { ContinuationErrorCode } from '@miniapp/shared';
import type { DbFunctionError } from '../../lib/db.js';

type ErrorCode = ContinuationErrorCode | 'INVALID_REQUEST';

const STATUS: Record<ErrorCode, number> = {
  CONTINUATION_TURNS_NOT_ENOUGH: 409,
  CONTINUATION_OWN_TURNS_NOT_ENOUGH: 409,
  CONTINUATION_LAST_TURN_INCOMPLETE: 409,
  CONTINUATION_CARD_NOT_PUBLIC: 409,
  CONTINUATION_TEST_SESSION: 409,
  CONTINUATION_COVER_REQUIRED: 400,
  CONTINUATION_UNAVAILABLE: 404,
  CONTINUATION_TAKEN_DOWN: 409,
  CONTINUATION_REQUEST_CONFLICT: 409,
  CONTINUATION_FORK_RATE_LIMITED: 429,
  CONTINUATION_SETTING_MISSING: 404,
  PROSE_PRESET_LIMIT: 409,
  PROSE_PRESET_NOT_FOUND: 404,
  PERSONA_LIMIT: 409,
  INVALID_REQUEST: 400,
};

const MESSAGE: Record<ErrorCode, string> = {
  CONTINUATION_TURNS_NOT_ENOUGH: '再聊几轮就能分享',
  CONTINUATION_OWN_TURNS_NOT_ENOUGH: '接手后再多聊一些才能分享',
  CONTINUATION_LAST_TURN_INCOMPLETE: '最后一轮没回完整，回完或重新生成再分享',
  CONTINUATION_CARD_NOT_PUBLIC: '这张卡没有公开，不能分享续章',
  CONTINUATION_TEST_SESSION: '试聊不能分享',
  CONTINUATION_COVER_REQUIRED: '换一张自己的封面',
  CONTINUATION_UNAVAILABLE: '这个续章已不可用',
  CONTINUATION_TAKEN_DOWN: '这个续章已被下架',
  CONTINUATION_REQUEST_CONFLICT: '请求已变化，请重试',
  CONTINUATION_FORK_RATE_LIMITED: '接手太频繁了，稍后再试',
  CONTINUATION_SETTING_MISSING: '分享者没有带这项设置',
  PROSE_PRESET_LIMIT: '文风偏好最多 10 套，请先删一套',
  PROSE_PRESET_NOT_FOUND: '这套文风偏好不存在',
  PERSONA_LIMIT: '人设库最多 50 个，请先删一个',
  INVALID_REQUEST: '请求内容不符合要求',
};

const BY_HINT: Record<string, ErrorCode> = {
  test_session: 'CONTINUATION_TEST_SESSION',
  card_not_public: 'CONTINUATION_CARD_NOT_PUBLIC',
  turns_not_enough: 'CONTINUATION_TURNS_NOT_ENOUGH',
  own_turns_not_enough: 'CONTINUATION_OWN_TURNS_NOT_ENOUGH',
  last_turn_incomplete: 'CONTINUATION_LAST_TURN_INCOMPLETE',
  cover_required: 'CONTINUATION_COVER_REQUIRED',
  taken_down: 'CONTINUATION_TAKEN_DOWN',
};

/** 用消息原文区分的（函数里 RAISE 的就是这个词） */
const BY_MESSAGE: Record<string, ErrorCode> = {
  prose_preset_limit: 'PROSE_PRESET_LIMIT',
  prose_preset_not_found: 'PROSE_PRESET_NOT_FOUND',
  persona_limit: 'PERSONA_LIMIT',
};

const BY_SQLSTATE: Record<string, ErrorCode> = {
  P0404: 'CONTINUATION_UNAVAILABLE',
  P0002: 'CONTINUATION_UNAVAILABLE',
  P0409: 'CONTINUATION_REQUEST_CONFLICT',
  // 同一个幂等键之前接手出来的对话已经删了：换新的请求号重来
  P0422: 'CONTINUATION_REQUEST_CONFLICT',
  P0429: 'CONTINUATION_FORK_RATE_LIMITED',
  '22023': 'INVALID_REQUEST',
};

export class ContinuationError extends Error {
  readonly status: number;
  constructor(
    readonly code: ErrorCode,
    message?: string,
    options?: ErrorOptions
  ) {
    super(message ?? MESSAGE[code], options);
    this.name = 'ContinuationError';
    this.status = STATUS[code];
  }
}

/** 轮数不够时 DETAIL 是还差几轮（数据库函数写的），带进提示里。 */
function remainingTurns(details: string | undefined): number | null {
  const value = Number(details);
  return Number.isInteger(value) && value > 0 ? value : null;
}

/** 认得的业务错误返回 ContinuationError；认不出返回 null，调用方按故障抛出。 */
export function toContinuationError(error: DbFunctionError): ContinuationError | null {
  const code =
    (error.hint ? BY_HINT[error.hint] : undefined) ??
    BY_MESSAGE[error.message] ??
    (error.code ? BY_SQLSTATE[error.code] : undefined);
  if (!code) return null;
  const remaining = remainingTurns(error.details);
  if (code === 'CONTINUATION_TURNS_NOT_ENOUGH' && remaining)
    return new ContinuationError(code, `再聊 ${remaining} 轮就能分享`, { cause: error.cause });
  if (code === 'CONTINUATION_OWN_TURNS_NOT_ENOUGH' && remaining)
    return new ContinuationError(code, `接手后再聊 ${remaining} 轮才能分享`, {
      cause: error.cause,
    });
  return new ContinuationError(code, undefined, { cause: error.cause });
}

/** 数据库调用失败：业务错误转 ContinuationError，其余包成普通错误（带 SQLSTATE，不带正文）。 */
export function throwDbError(error: DbFunctionError, what: string): never {
  const mapped = toContinuationError(error);
  if (mapped) throw mapped;
  throw new Error(`${what}失败（${error.code ?? 'unknown'}）`, { cause: error.cause });
}
