/**
 * backend / features / conversations / errors.ts
 *
 * 业务错误码 → HTTP 状态码的唯一收口（M3b）。
 *
 * M1 的仓库层已经把 migration 070 的 SQLSTATE 翻成了 shared 的 ConversationErrorCode
 * （见 conversation-errors.ts），这里只做最后一跳。八条路由共用一处 switch，
 * 免得「重生成不是最后一轮」在一条路由上是 409、在另一条上是 400。
 */

import type { FastifyReply } from 'fastify';
import { fail, type ConversationErrorCode } from '@miniapp/shared';
import { ConversationRepositoryError } from '../../infrastructure/repositories/conversation-errors.js';

const HTTP_STATUS: Record<ConversationErrorCode, number> = {
  session_not_found: 404,
  character_not_found: 404,
  // 会话已有一条未收口的 streaming 回复，是状态冲突而不是请求错误
  session_busy: 409,
  insufficient_balance: 402,
  // 同上：只允许对最后一轮重生成，请求本身没毛病，是会话状态不允许
  regenerate_not_allowed: 409,
  branch_not_allowed: 409,
  branch_request_conflict: 409,
  branch_rate_limited: 429,
  reply_like_not_allowed: 409,
  message_change_not_allowed: 409,
  message_change_conflict: 409,
  upstream_error: 502,
  upstream_timeout: 504,
  first_token_timeout: 504,
  fallback_first_token_timeout: 504,
  primary_first_token_timeout: 504,
  guest_turn_limit: 403,
  guest_chat_unavailable: 503,
  // 续章开头隐藏的轮次：会话状态不允许，不是请求格式错误
  turn_hidden: 409,
  creator_test_round_limit: 409,
  creator_test_unavailable: 503,
  creator_test_not_allowed: 400,
};

const DEFAULT_MESSAGE: Record<ConversationErrorCode, string> = {
  session_not_found: '会话不存在',
  character_not_found: '角色卡不存在',
  session_busy: '这个会话还有一条回复正在生成，请稍后再试',
  insufficient_balance: '星尘余额不足',
  regenerate_not_allowed: '只能重新生成最后一轮回复',
  branch_not_allowed: '这条回复暂时无法开启分支，请刷新后再试',
  branch_request_conflict: '分支请求已变更，请重新选择回复',
  branch_rate_limited: '刚刚创建了较多分支，请稍后再试',
  reply_like_not_allowed: '这条回复已变更，请刷新后再试',
  message_change_not_allowed: '只能修改最近10轮消息，这条消息可能已更新',
  message_change_conflict: '这条消息已在别处修改，请查看最新内容后再试',
  upstream_error: '生成服务暂时不可用，请稍后再试',
  upstream_timeout: '请求处理超时，请重试。',
  first_token_timeout: '这次响应有点慢，请重试。',
  fallback_first_token_timeout: '这次响应有点慢，请重试。',
  primary_first_token_timeout: '这次响应有点慢，请重试。',
  guest_turn_limit: '游客已经聊满了，注册后接着聊',
  guest_chat_unavailable: '现在游客聊天暂不可用，注册后接着聊',
  turn_hidden: '前面的剧情是接手来的，这一轮不能修改',
  creator_test_round_limit: '这段试聊满 8 轮了，请清空重来',
  creator_test_unavailable: '畅聊暂时不可用，稍后再试',
  creator_test_not_allowed: '这不是试聊对话',
};

export function conversationErrorStatus(code: ConversationErrorCode): number {
  return HTTP_STATUS[code];
}

/**
 * 仓库层业务错误 → HTTP 响应。不是 ConversationRepositoryError 就返回 false，
 * 由调用方按 500 处理——把未知异常吞成 4xx 会让真正的故障看起来像用户操作失误。
 */
export function sendConversationError(reply: FastifyReply, error: unknown): boolean {
  if (!(error instanceof ConversationRepositoryError)) return false;

  const status = conversationErrorStatus(error.code);
  void reply.status(status).send(fail(error.code, DEFAULT_MESSAGE[error.code]));
  return true;
}
