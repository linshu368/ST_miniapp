import type { ChatMessage } from '@miniapp/shared';

/**
 * 离开对话页时正在写的那一轮。匹配规则与 use-conversation-turn 的 findPendingTurnMessage 相同：
 * 有 assistantMessageId 就按 id；否则按本请求 UUID + turn + revision（同轮并发设备只能靠 UUID 区分）。
 */
export interface ReplyTarget {
  requestId?: string;
  assistantMessageId: string | null;
  turnIndex: number;
  revision: number;
}

function matches(message: ChatMessage, sessionId: string, target: ReplyTarget): boolean {
  if (message.role !== 'assistant' || message.session_id !== sessionId) return false;
  if (target.assistantMessageId) return message.id === target.assistantMessageId;
  return (
    Boolean(target.requestId) &&
    message.request_id === target.requestId &&
    message.turn_index === target.turnIndex &&
    message.revision === target.revision
  );
}

/**
 * 这一轮出没出结果。完成、中断、失败一视同仁：只要落库的那条不再是 streaming，就该叫用户回去看。
 * target 为 null（离开时不是本页发起的生成，只知道服务端还有一条在写）：库里没有 streaming 的 assistant 即可。
 * 库里还找不到目标那条（服务端还没落库）不算出结果，交给调用方的超时兜底。
 */
export function isReplySettled(
  messages: readonly ChatMessage[],
  sessionId: string,
  target: ReplyTarget | null
): boolean {
  if (!target) {
    return !messages.some(
      (message) =>
        message.role === 'assistant' &&
        message.session_id === sessionId &&
        message.status === 'streaming'
    );
  }
  const found = messages.find((message) => matches(message, sessionId, target));
  return Boolean(found && found.status !== 'streaming');
}
