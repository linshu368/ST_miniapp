import { createUuid as createConversationRequestId } from '@/lib/uuid';
/**
 * 对话链路的流式客户端，也是前端唯一的 SSE 入口。
 *
 * 四条约束决定了它不能用通用的 OpenAI 风格流客户端：事件是 ConversationStreamEvent
 * 而非 { content } 分片；终态是 done 事件而非 [DONE] 哨兵；delta 是增量而非累积全文；
 * 非 2xx 必须保留响应体——402 的响应体里带着充值文案要用的两个金额。
 *
 * 契约见 packages/shared/src/api/conversations.ts。
 */

import type {
  ConversationErrorCode,
  ConversationStreamDoneEvent,
  ConversationStreamEvent,
  ConversationStreamStartEvent,
  CreatorTestTurnOptions,
} from '@miniapp/shared';
import { ADVANCED_CHAT_TURN_LIMIT_MS } from '@miniapp/shared';
import { flushSync } from 'react-dom';
import { getRawInitData, INIT_DATA_HEADER } from '@/lib/telegram/auth';
import { currentClientSurface } from '@/lib/policy/defaults';
import { createLogger } from '@/lib/logger';
import { API_URL } from './client';
import { lobbyViewerScope } from '@/lib/lobby-recommendation-state';
import { useOnboardingStore } from '@/stores/onboarding-store';
import { noteCompletedRound } from '@/lib/growth/prompt-visit';

const log = createLogger('conversation-stream');
export const CONVERSATION_RECOVERING_MESSAGE = '正在接回这条回复，请稍候';
/** The first-token clock passed but the server has not failed the turn, so it is not an error. */
export const CONVERSATION_SLOW_NETWORK_MESSAGE = '网络有点慢，正在接收回复';

export interface InsufficientBalanceDetail {
  creditsRequired: number;
  creditsAvailable: number;
}

/**
 * 流式请求的失败。`code` 优先取业务错误码，取不到时为 undefined，调用方按 status 兜底。
 * `balance` 只在 402 且响应体是裸形状时有值。
 */
export class ConversationStreamError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: ConversationErrorCode | string,
    readonly balance?: InsufficientBalanceDetail,
    readonly recoverable = false
  ) {
    super(message);
    this.name = 'ConversationStreamError';
  }
}

export interface ConversationTurnInput {
  mode: 'send' | 'regenerate';
  content?: string;
  /** 高级卡点了第几条开场白；原文由服务端取，content 只用来先显示 */
  openingIndex?: number;
  /** 高级卡「继续剧情」：玩家没说话，content 为空串 */
  continueStory?: boolean;
  /** 高级卡「续写」：mode 为 regenerate，新写的接在最后一条回复后面 */
  continueReply?: boolean;
  /** 整轮最多等多久，缺省 CONVERSATION_STREAM_DEADLINE_MS */
  deadlineMs?: number;
}

export interface StreamTurnOptions {
  sessionId: string;
  /** 本次提交的 UUID，持久化后用于 start 前安全定位本请求。 */
  requestId?: string;
  /** Captured when submitting; toggling later never changes an in-flight turn. */
  thinkingEnabled?: boolean;
  /** 整轮最多等多久，缺省 CONVERSATION_STREAM_DEADLINE_MS */
  deadlineMs?: number;
  /** 有值 = 发消息；省略 = 重生成（后端自行判定轮次，无入参） */
  content?: string;
  openingIndex?: number;
  continueStory?: boolean;
  continueReply?: boolean;
  /** 角色卡试聊：模型和「自定义」随这一轮带上；试聊不算新人引导和增长弹窗的轮数 */
  creatorTest?: CreatorTestTurnOptions;
  signal?: AbortSignal;
  /** 上游已接受本次生成，落库后的 id 到手，可以挂占位气泡了 */
  onStart: (event: ConversationStreamStartEvent) => void;
  /** 已按帧攒批的增量文本，不是累积全文 */
  onDelta: (text: string) => void;
  onReasoning?: (text: string) => void;
  /** 出字后兜底重写：清空这条回复已显示的正文与思考，之后的增量是重写内容 */
  onReset?: () => void;
  onDone: (event: ConversationStreamDoneEvent) => void;
  onDispatched?: (url: string) => void;
  onFirstDeltaReceived?: () => void;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function readString(source: Record<string, unknown>, key: string): string | undefined {
  const value = source[key];
  return typeof value === 'string' ? value : undefined;
}

/**
 * 把非 2xx 响应翻成结构化错误。
 *
 * 两种 body 形状都要认：
 *   - 余额不足走 InsufficientBalanceErrorResponse，是 { error: { type, credits_* } } 的裸形状，
 *     没有 success 字段，两个金额是充值提示文案的输入；
 *   - 其余业务错误走标准 envelope { success: false, error: { code, message } }。
 */
async function toStreamError(response: Response): Promise<ConversationStreamError> {
  const body: unknown = await response.json().catch(() => null);
  const error = isRecord(body) && isRecord(body.error) ? body.error : null;

  if (error) {
    const message = readString(error, 'message');

    if (readString(error, 'type') === 'insufficient_balance') {
      return new ConversationStreamError(
        message ?? '星尘余额不足',
        response.status,
        'insufficient_balance',
        {
          creditsRequired: Number(error.credits_required ?? 0),
          creditsAvailable: Number(error.credits_available ?? 0),
        }
      );
    }

    const code = readString(error, 'code');
    if (code) {
      return new ConversationStreamError(
        message ?? `请求失败（${response.status}）`,
        response.status,
        code
      );
    }
  }

  return new ConversationStreamError(`请求失败（${response.status}）`, response.status);
}

/**
 * 增量攒批：上游逐 token 吐字时，直接每片 setState 会把重渲染次数拉到 token 量级。
 * 首个有效 token 立即提交，其余合并到一帧一次，避免把后续重渲染次数拉到 token 量级。
 */
function createDeltaBatcher(onDelta: (text: string) => void) {
  const schedule: (callback: () => void) => void =
    typeof requestAnimationFrame === 'function'
      ? (callback) => {
          requestAnimationFrame(callback);
        }
      : (callback) => {
          setTimeout(callback, 16);
        };

  let pending = '';
  let scheduled = false;

  const flush = (): void => {
    scheduled = false;
    if (!pending) return;
    const text = pending;
    pending = '';
    onDelta(text);
  };

  return {
    push(text: string, immediate = false): void {
      if (!text) return;
      pending += text;
      if (immediate) {
        flush();
        return;
      }
      if (scheduled) return;
      scheduled = true;
      schedule(flush);
    },
    /** 收流前同步冲一次，保证最后一批增量不会掉在未执行的回调里 */
    flush,
    /** 丢掉还没提交的增量（重写开始时，旧内容不再显示） */
    discard(): void {
      pending = '';
    },
  };
}

export { createUuid as createConversationRequestId } from '@/lib/uuid';

/**
 * 只算成功的新一轮，不算重新生成，也不会重复计数：新人引导的跨卡计轮，
 * 加上增长弹窗「本次打开新完成的轮数」。
 */
function recordNewTurn(guideScope: string, turnId: string): void {
  useOnboardingStore.getState().recordCompletedTurn(guideScope, turnId);
  noteCompletedRound();
}

/**
 * 发一轮消息或重生成，把 SSE 事件分发到回调。
 *
 * 关于 abort：它只停止本地读流。后端明确不因客户端断开而终止生成（sse.ts），
 * 仍会跑到 [DONE] 并落库、照常扣费。所以 abort 之后必须让会话详情失效重取，
 * 否则用户看到的是半截内容而库里已经是完整的。
 */
async function fetchConversationResponse(options: StreamTurnOptions) {
  const { sessionId, content, signal } = options;

  const path =
    content === undefined
      ? `/api/v1/conversations/${encodeURIComponent(sessionId)}/regenerate`
      : `/api/v1/conversations/${encodeURIComponent(sessionId)}/messages`;

  const headers = new Headers({
    'Content-Type': 'application/json',
    Accept: 'text/event-stream',
    'X-Request-Id': options.requestId ?? createConversationRequestId(),
    'X-Client-Surface': currentClientSurface(),
  });
  const initData = getRawInitData();
  if (initData) headers.set(INIT_DATA_HEADER, initData);

  const url = `${API_URL}${path}`;
  options.onDispatched?.(url);
  const response = await fetch(url, {
    method: 'POST',
    credentials: initData ? 'omit' : 'include',
    headers,
    body: JSON.stringify({
      ...(content === undefined ? {} : { content }),
      ...(options.openingIndex === undefined ? {} : { opening_index: options.openingIndex }),
      ...(options.continueStory ? { continue_story: true } : {}),
      ...(options.continueReply ? { continue_reply: true } : {}),
      ...(options.requestId ? { request_id: options.requestId } : {}),
      thinking_enabled: options.thinkingEnabled ?? true,
      first_token_measurement: 'client_committed_v4',
      ...(options.creatorTest ? { creator_test: options.creatorTest } : {}),
    }),
    signal,
    cache: 'no-store',
  });

  // A transport can deliver headers after cancellation; registering an abort listener then is too late.
  if (signal?.aborted) {
    await response.body?.cancel().catch(() => undefined);
    throw new DOMException('Stream disconnected', 'AbortError');
  }

  if (response.status === 401 && !initData && typeof window !== 'undefined')
    window.dispatchEvent(new Event('st_auth_expired'));
  if (!response.ok) throw await toStreamError(response);
  if (!response.body) {
    throw new ConversationStreamError(
      '响应体为空',
      response.status,
      'upstream_error',
      undefined,
      true
    );
  }

  return { response, body: response.body };
}

async function readConversationStream(options: StreamTurnOptions): Promise<void> {
  const { signal, onStart, onDelta, onDone } = options;
  const { response, body } = await fetchConversationResponse(options);
  const reader = body.getReader();
  const stopReader = () => {
    void reader.cancel().catch(() => undefined);
  };
  signal?.addEventListener('abort', stopReader, { once: true });
  if (signal?.aborted) stopReader();
  const decoder = new TextDecoder('utf-8');
  const batcher = createDeltaBatcher(onDelta);
  const reasoningBatcher = createDeltaBatcher((text) => options.onReasoning?.(text));

  let buffer = '';
  let finished = false;
  let firstTokenFlushed = false;
  // 这一轮显示不显示思考过程：默认跟开关；服务端在 start 里说要显示（畅聊免费模型关不掉思考）就显示
  let revealReasoning = options.thinkingEnabled !== false;

  const pushText = (batch: ReturnType<typeof createDeltaBatcher>, text: string): void => {
    const meaningful = text.trim().length > 0;
    if (meaningful) options.onFirstDeltaReceived?.();
    // Do not spend an animation frame on the first usable token. React commit
    // still decides success; only subsequent text uses the existing batching.
    const immediate = meaningful && !firstTokenFlushed;
    if (immediate) {
      firstTokenFlushed = true;
      // React 18 also batches promise callbacks. Commit the one first token
      // before decoding more buffered frames; later tokens still batch by frame.
      flushSync(() => batch.push(text, true));
    } else batch.push(text);
  };

  const handle = (event: ConversationStreamEvent): void => {
    switch (event.type) {
      case 'start':
        if (event.thinking_enabled === true) revealReasoning = true;
        onStart(event);
        return;
      case 'delta':
        // Thinking and answer characters share the first-token contract; flush thinking first.
        reasoningBatcher.flush();
        if (typeof event.text === 'string') {
          pushText(batcher, event.text);
        }
        return;
      case 'reasoning':
        batcher.flush();
        if (revealReasoning && typeof event.text === 'string') {
          pushText(reasoningBatcher, event.text);
        }
        return;
      case 'reset':
        [batcher, reasoningBatcher].forEach((item) => item.discard());
        return options.onReset?.();
      case 'done':
      case 'error':
        // 终态之前把攒着的增量放出去，否则最后一批会晚于 done 到达渲染层
        reasoningBatcher.flush();
        batcher.flush();
        finished = true;
        if (event.type === 'done') return onDone(event);
        throw new ConversationStreamError(event.message, response.status, event.code);
    }
  };

  try {
    while (!finished) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      // 最后一段可能是被切断的半行，留到下一个 chunk 再拼
      buffer = lines.pop() ?? '';

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('data:')) continue;

        const payload = trimmed.slice('data:'.length).trim();
        if (!payload) continue;

        let event: ConversationStreamEvent;
        try {
          event = JSON.parse(payload) as ConversationStreamEvent;
        } catch {
          // 单帧解析失败不该毁掉整条流：漏一片增量远好于把已生成的内容全丢掉
          log.warn('无法解析的 SSE 帧，已跳过');
          continue;
        }
        if (!isRecord(event)) continue;
        handle(event);
        if (finished) break;
      }
    }
  } finally {
    reasoningBatcher.flush();
    batcher.flush();
    signal?.removeEventListener('abort', stopReader);
    reader.releaseLock();
    // 提前收口时主动断开，避免后端继续往一个没人读的连接里写
    if (finished) await body.cancel().catch(() => undefined);
  }

  if (!finished) {
    throw new ConversationStreamError(
      '生成中断了，再点一次重新来',
      response.status,
      'upstream_error',
      undefined,
      true
    );
  }
}

// 后端 110 秒内终止活跃生成、120 秒回收残留；前端留出收口余量，心跳不延长无正文等待。
export const CONVERSATION_STREAM_IDLE_TIMEOUT_MS = 130_000;
export const CONVERSATION_STREAM_DEADLINE_MS = 150_000;
/** 大世界卡后端写得更久，前端跟着多等，同样留出收口余量 */
export const ADVANCED_STREAM_DEADLINE_MS = ADVANCED_CHAT_TURN_LIMIT_MS + 40_000;

export async function streamConversationTurn(options: StreamTurnOptions): Promise<void> {
  if (options.signal?.aborted) throw new DOMException('Stream disconnected', 'AbortError');
  const guideScope = lobbyViewerScope();
  const controller = new AbortController();
  let idleTimer: ReturnType<typeof setTimeout>;
  let deadlineTimer: ReturnType<typeof setTimeout>;
  let rejectStopped: (reason: unknown) => void = () => undefined;
  const stopped = new Promise<never>((_resolve, reject) => {
    rejectStopped = reject;
  });
  const timeout = () => {
    rejectStopped(
      new ConversationStreamError(
        CONVERSATION_RECOVERING_MESSAGE,
        408,
        'upstream_error',
        undefined,
        true
      )
    );
    controller.abort();
  };
  const resetIdle = () => {
    clearTimeout(idleTimer);
    idleTimer = setTimeout(timeout, CONVERSATION_STREAM_IDLE_TIMEOUT_MS);
  };
  const abort = () => {
    rejectStopped(new DOMException('Stream disconnected', 'AbortError'));
    controller.abort();
  };
  options.signal?.addEventListener('abort', abort, { once: true });
  resetIdle();
  deadlineTimer = setTimeout(timeout, options.deadlineMs ?? CONVERSATION_STREAM_DEADLINE_MS);
  if (options.signal?.aborted) abort();
  try {
    await Promise.race([
      stopped,
      readConversationStream({
        ...options,
        signal: controller.signal,
        onStart: (event) => {
          if (!controller.signal.aborted) options.onStart(event);
        },
        onDelta: (text) => {
          if (controller.signal.aborted) return;
          if (text) resetIdle();
          options.onDelta(text);
        },
        onReasoning: (text) => {
          if (controller.signal.aborted) return;
          if (text) resetIdle();
          options.onReasoning?.(text);
        },
        onDone: (event) => {
          if (controller.signal.aborted) return;
          options.onDone(event);
          if (options.content !== undefined && event.status === 'complete' && !options.creatorTest)
            recordNewTurn(
              guideScope,
              `${options.sessionId}:${options.requestId ?? event.assistant_message_id}`
            );
        },
      }),
    ]);
  } finally {
    clearTimeout(idleTimer!);
    clearTimeout(deadlineTimer);
    options.signal?.removeEventListener('abort', abort);
  }
}
