import {
  readPostprocessVersion,
  type ChatMessage,
  type ChatMessageStatus,
  type ConversationStreamStartEvent,
} from '@miniapp/shared';

/** 流式期间叠在落库态之上的临时态。刻意不进 query cache，理由见 lib/api/conversations.ts */
export interface StreamingTurn {
  /** 重生成时要把落库的最后一条 assistant 消息藏起来，换成这条正在写的 */
  mode: 'send' | 'regenerate';
  /** 同一 turn/revision 的并发设备只能按本请求 UUID 归属。 */
  requestId?: string;
  /** 本地先构造的用户气泡，start 到达后换成真 id；重生成时为 null */
  userMessage: ChatMessage | null;
  assistantMessageId: string | null;
  turnIndex: number;
  revision: number;
  /** 高级卡续写：旧回复一直留着，直到换成接着它写的新版本 */
  continuing?: boolean;
  /** 续写时这条回复原来的文字，text 从它开始往后加 */
  prefix?: string;
  text: string;
  /** Retain flushed text after the local stream ends until this revision is durable. */
  status?: Exclude<ChatMessageStatus, 'streaming'>;
  /** Unacknowledged terminal responses survive starting the next local turn. */
  retained?: Omit<StreamingTurn, 'retained'>[];
  /**
   * 只来自本轮 start。缺失按 null。增量到达时不能改写，也不能改读当前配置。
   * start 之前还没有 assistant 气泡，这个 null 不会被展示成另一条规则。
   */
  postprocessVersion: number | null;
}

/** 发送后先显示的玩家气泡 */
export function optimisticUserMessage(sessionId: string, content: string): ChatMessage {
  return {
    id: `local:${Date.now()}`,
    session_id: sessionId,
    turn_index: Number.MAX_SAFE_INTEGER,
    role: 'user',
    revision: 0,
    content,
    status: 'complete',
    error_code: null,
    finish_reason: null,
    model_id: null,
    created_at: new Date().toISOString(),
  };
}

export function applyStreamStart(
  turn: StreamingTurn,
  event: ConversationStreamStartEvent
): StreamingTurn {
  return {
    ...turn,
    assistantMessageId: event.assistant_message_id,
    turnIndex: event.turn_index,
    revision: event.revision,
    postprocessVersion: readPostprocessVersion(event.postprocess_version),
    ...(event.continued_reply
      ? { prefix: event.continued_reply, text: event.continued_reply }
      : {}),
    userMessage: turn.userMessage
      ? {
          ...turn.userMessage,
          id: event.user_message_id ?? turn.userMessage.id,
          turn_index: event.turn_index,
          revision: event.revision,
        }
      : null,
  };
}

/** 只追加原文。版本停留在 start 写下来的那一个。 */
export function appendStreamText(turn: StreamingTurn, text: string): StreamingTurn {
  return { ...turn, text: turn.text + text };
}

/** 出字后兜底重写：清掉这次已显示的正文，版本不变（同一条回复）；续写退回到原来的文字 */
export function resetStreamText(turn: StreamingTurn): StreamingTurn {
  return { ...turn, text: turn.prefix ?? '' };
}

/** A newer server revision supersedes old local text; the same revision must retain it. */
export function hasPersistedStreamReplacement(
  persisted: ChatMessage[],
  streaming: StreamingTurn,
  sessionId: string | null
): boolean {
  return persisted.some(
    (message) =>
      message.role === 'assistant' &&
      message.session_id === sessionId &&
      // 每次重新生成都是新编号，写完的旧版只能按「同一轮、更新的一版」认
      ((Boolean(streaming.status) &&
        message.turn_index === streaming.turnIndex &&
        message.revision > streaming.revision) ||
        (message.id === streaming.assistantMessageId &&
          ((message.edit_version ?? 0) > 0 ||
            message.deleted ||
            message.revision > streaming.revision ||
            (message.revision === streaming.revision &&
              message.request_id === streaming.requestId &&
              message.status !== 'streaming' &&
              message.content.length >= streaming.text.length))))
  );
}

export function dropCurrentStreamingTurn(turn: StreamingTurn | null): StreamingTurn | null {
  const retained = turn?.retained ?? [];
  const previous = retained.at(-1);
  return previous ? { ...previous, retained: retained.slice(0, -1) } : null;
}

export function prunePersistedStreamingTurns(
  turn: StreamingTurn | null,
  persisted: ChatMessage[],
  sessionId: string | null
): StreamingTurn | null {
  if (!turn) return null;
  const retained = turn.retained?.filter(
    (previous) => !hasPersistedStreamReplacement(persisted, previous, sessionId)
  );
  const next = retained?.length !== turn.retained?.length ? { ...turn, retained } : turn;
  return turn.status && hasPersistedStreamReplacement(persisted, turn, sessionId)
    ? dropCurrentStreamingTurn(next)
    : next;
}

/** 末尾整轮都删掉的不算：删到哪里，哪里就是最后一轮，可以从那里重新生成（与后端 start_chat_history_regeneration 一致）。 */
export function withoutDeletedTail(messages: ChatMessage[]): ChatMessage[] {
  let end = messages.length;
  while (end > 0 && messages[end - 1]!.deleted) {
    const turn = messages[end - 1]!.turn_index;
    let start = end;
    while (start > 0 && messages[start - 1]!.turn_index === turn) start -= 1;
    if (!messages.slice(start, end).every(({ deleted }) => deleted)) break;
    end = start;
  }
  return end === messages.length ? messages : messages.slice(0, end);
}

/** 重新生成写的是没删掉的最后一轮；新的一轮从用过的编号后面接着编，删掉的也占着编号。 */
export function turnToWrite(messages: ChatMessage[], mode: 'send' | 'regenerate') {
  if (mode === 'send') return { turnIndex: (messages.at(-1)?.turn_index ?? 0) + 1, revision: 0 };
  const last = withoutDeletedTail(messages).at(-1);
  return { turnIndex: last?.turn_index ?? 1, revision: (last?.revision ?? 0) + 1 };
}

export function mergeStreamingMessages(
  persisted: ChatMessage[],
  streaming: StreamingTurn | null,
  sessionId: string | null
): ChatMessage[] {
  if (!streaming) return persisted;
  if (streaming.retained?.length) {
    const { retained, ...current } = streaming;
    const withRetained = retained.reduce(
      (messages, previous) => mergeStreamingMessages(messages, previous, sessionId),
      persisted
    );
    return mergeStreamingMessages(withRetained, current, sessionId);
  }

  // 重生成写的是同一轮的新版本，落库的旧版本要让位，否则会并排出现两条 assistant
  const kept = withoutDeletedTail(persisted);
  const rewritten = kept.at(-1);
  const base =
    streaming.mode === 'regenerate' &&
    !(streaming.continuing && !streaming.assistantMessageId) &&
    rewritten?.role === 'assistant' &&
    (rewritten.revision < streaming.revision ||
      rewritten.id === streaming.assistantMessageId ||
      (streaming.requestId && rewritten.request_id === streaming.requestId))
      ? kept.slice(0, -1)
      : persisted;

  const persistedAssistant = persisted.find(
    (message) =>
      message.role === 'assistant' &&
      message.session_id === sessionId &&
      message.revision === streaming.revision &&
      (!streaming.status || message.request_id === streaming.requestId) &&
      (streaming.assistantMessageId
        ? message.id === streaming.assistantMessageId
        : Boolean(streaming.requestId) &&
          message.request_id === streaming.requestId &&
          message.turn_index === streaming.turnIndex &&
          message.revision === streaming.revision)
  );
  // 详情轮询可能先于 SSE done，已确认终态时优先展示服务端正文。
  if (
    hasPersistedStreamReplacement(persisted, streaming, sessionId) ||
    (!streaming.status && persistedAssistant && persistedAssistant.status !== 'streaming')
  )
    return persisted;
  const persistedUser = streaming.userMessage
    ? persisted.find(
        (message) =>
          message.role === 'user' &&
          (message.id === streaming.userMessage?.id ||
            (persistedAssistant && message.id === `${persistedAssistant.id}:user`))
      )
    : undefined;
  const assistantMessageId = streaming.assistantMessageId ?? persistedAssistant?.id;
  const merged = base.filter(
    (message) =>
      message.id !== assistantMessageId &&
      message.id !== streaming.userMessage?.id &&
      message.id !== persistedUser?.id
  );
  if (streaming.userMessage) merged.push(persistedUser ?? streaming.userMessage);
  if (assistantMessageId) {
    merged.push({
      id: assistantMessageId,
      session_id: sessionId ?? '',
      turn_index: streaming.turnIndex,
      role: 'assistant',
      revision: streaming.revision,
      request_id: streaming.requestId,
      content:
        persistedAssistant && persistedAssistant.content.length > streaming.text.length
          ? persistedAssistant.content
          : streaming.text,
      status: streaming.status ?? 'streaming',
      error_code: null,
      finish_reason: null,
      model_id: null,
      postprocess_version: streaming.postprocessVersion,
      created_at: new Date().toISOString(),
    });
  }
  return merged;
}
