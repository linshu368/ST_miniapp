'use client';

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import * as Sentry from '@sentry/nextjs';
import {
  DEFAULT_FIRST_TOKEN_DEADLINE_MS,
  FIRST_TOKEN_RETRY_MESSAGE,
  type ChatMessage,
  type ChatMessageStatus,
  type CreatorTestTurnOptions,
  type GetConversationData,
} from '@miniapp/shared';
import { useQueryClient } from '@tanstack/react-query';

import {
  ConversationStreamError,
  CONVERSATION_RECOVERING_MESSAGE,
  CONVERSATION_SLOW_NETWORK_MESSAGE,
  createConversationRequestId,
  streamConversationTurn,
} from '@/lib/api/conversation-stream';
import { ApiClientError } from '@/lib/api/client';
import { connectionVerifiedAgeMs } from '@/lib/api/connection-warmth';
import { reportConversationFirstToken } from '@/lib/api/first-token-reports';
import {
  conversationKeys,
  fetchConversationDetail,
  useCancelConversationTurnMutation,
} from '@/lib/api/conversations';
import { paymentKeys } from '@/lib/api/payment';
import { modelCatalogKeys } from '@/lib/api/models';
import { freeZoneSwitchNoticeText } from '@/lib/free-zone';
import { createLogger } from '@/lib/logger';
import {
  appendStreamText,
  applyStreamStart,
  resetStreamText,
  dropCurrentStreamingTurn,
  prunePersistedStreamingTurns,
  mergeStreamingMessages,
  type StreamingTurn,
} from '@/lib/merge-streaming-messages';
import {
  isInsufficientCreditsError,
  redirectToRecharge,
  requiredCreditsFromError,
} from '@/lib/recharge-redirect';
import { feedbackAfterPaint, startAction } from '@/lib/perf/action-tracker';
import { getMetricDimensions } from '@/lib/perf/env-tags';
import {
  appendMessageThinking,
  clearMessageThinking,
  messageThinkingKey,
  updateSessionThinking,
  type MessageThinkingMap,
} from '@/lib/chat-thinking';

import { FirstTokenObservation } from '@/lib/perf/first-token-observation';
import { RoleplayReplyTiming } from '@/lib/perf/roleplay-timing';
import { rejectGuestTurn, UNACCEPTED_TURN_CODES } from './use-guest-chat-limit';

const REPLY_STALLED_NOTICE_MS = 8_000;
const NETWORK_REPORT_DELAY_MS = 1_000;
export const CANCEL_DISCOVERY_DEADLINE_MS = 30_000;
const log = createLogger('conversation-turn');

/**
 * 端到端体验耗时：点击发送 → 首字 / 完整回复出现在聊天区域。
 * 和 action_stall 的区别——那个只测「UI 有没有反馈」，这个测真实等待时长，
 * 用来回答「聊天到底快不快」而不是「按钮卡没卡」。
 */
function reportChatLatency(
  metric: 'chat.first_token.duration' | 'chat.full_reply.duration',
  durationMs: number,
  attributes: { character_id: string; action?: 'send' | 'regenerate'; outcome?: string }
): void {
  try {
    Sentry.metrics.distribution(metric, durationMs, {
      unit: 'millisecond',
      attributes: { ...attributes, ...getMetricDimensions() },
    });
  } catch (error) {
    log.warn(`${metric} report failed`, error);
  }
}

interface UseConversationTurnOptions {
  characterId: string;
  firstTokenDeadlineMs?: number;
  sessionId: string | null;
  selectedModelId: string | null;
  thinkingEnabled?: boolean;
  persistedMessages: ChatMessage[];
  returnTo: string;
  onSessionGone: () => void;
  goBack: () => void;
  onRestoreSendContent: (content: string) => void;
  /** 深度思考关着、这一轮却照样收到了思考过程（模型关不掉思考），每轮最多报一次 */
  onThinkingIgnored?: (modelId: string) => void;
  /** 角色卡试聊：发送那一刻读一次（模型、自定义），随请求带上 */
  creatorTest?: () => CreatorTestTurnOptions;
}

type PendingTurn = {
  sessionId: string;
  turnIndex: number;
  revision: number;
  assistantMessageId: string | null;
  requestId: string;
  unaccepted?: boolean;
};

/** start 可能被缓冲；turn/revision 不能区分同时提交的设备，必须核对本请求 UUID。 */
export function findPendingTurnMessage(
  messages: ChatMessage[],
  pending: PendingTurn
): ChatMessage | undefined {
  return messages.find(
    (message) =>
      message.role === 'assistant' &&
      message.session_id === pending.sessionId &&
      (pending.assistantMessageId
        ? message.id === pending.assistantMessageId
        : message.request_id === pending.requestId &&
          message.turn_index === pending.turnIndex &&
          message.revision === pending.revision)
  );
}

/**
 * 一轮对话的发送 / 重生成 / 停止。流式临时态、卡顿提示、402 与流内失败都在这里。
 * 会话身份不在这里，见 use-chat-session。
 */
export function useConversationTurn({
  characterId,
  firstTokenDeadlineMs = DEFAULT_FIRST_TOKEN_DEADLINE_MS,
  sessionId,
  selectedModelId,
  thinkingEnabled = true,
  persistedMessages,
  returnTo,
  onSessionGone,
  goBack,
  onRestoreSendContent,
  onThinkingIgnored,
  creatorTest,
}: UseConversationTurnOptions) {
  const router = useRouter();
  const thinkingIgnoredRef = useRef(onThinkingIgnored);
  thinkingIgnoredRef.current = onThinkingIgnored;
  const creatorTestRef = useRef(creatorTest);
  creatorTestRef.current = creatorTest;
  const queryClient = useQueryClient();
  const cancelMutation = useCancelConversationTurnMutation();
  const cancelTurn = cancelMutation.mutateAsync;

  const [streaming, setStreaming] = useState<StreamingTurn | null>(null);
  const [thinkingState, setThinkingState] = useState<{
    sessionId: string | null;
    messages: MessageThinkingMap;
  }>({ sessionId, messages: {} });
  const thinkingByMessage = useMemo(() => {
    const recovered: Record<string, string> = {};
    for (const message of persistedMessages) {
      if (message.reasoning) recovered[messageThinkingKey(message)] = message.reasoning;
    }
    if (thinkingState.sessionId === sessionId) {
      for (const [key, text] of Object.entries(thinkingState.messages)) {
        if (text.length > (recovered[key]?.length ?? 0)) recovered[key] = text;
      }
    }
    return recovered;
  }, [persistedMessages, thinkingState, sessionId]);
  const [replyStalled, setReplyStalled] = useState(false);
  const [streamError, setStreamError] = useState<string | null>(null);
  /** 畅聊模型今天用满、这一轮自动换了模型：挂在这条回复下的轻提示 */
  const [freeZoneSwitchNotice, setFreeZoneSwitchNotice] = useState<{
    messageId: string;
    text: string;
  } | null>(null);
  const observationRef = useRef<FirstTokenObservation | null>(null);
  const replyTimingRef = useRef<RoleplayReplyTiming | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const pendingRef = useRef<PendingTurn | null>(null);
  const requestRef = useRef<symbol | null>(null);
  const recoveryProbeRef = useRef<string | null>(null);
  const cancelRef = useRef<symbol | null>(null);
  const sessionRef = useRef(sessionId);
  sessionRef.current = sessionId;
  const [cancelling, setCancelling] = useState(false);

  // 切会话时先清理旧请求，必须早于下方首字 commit 裁决与浏览器绘制。
  useLayoutEffect(() => {
    replyTimingRef.current?.finish('page_left');
    replyTimingRef.current = null;
    observationRef.current?.unavailable('page_left');
    observationRef.current = null;
    requestRef.current = null;
    pendingRef.current = null;
    cancelRef.current = null;
    setCancelling(false);
    abortRef.current?.abort();
    abortRef.current = null;
    setStreaming(null);
    setThinkingState({ sessionId, messages: {} });
    setStreamError(null);
  }, [sessionId]);

  // 离开页面时停掉读流。后端不会因此终止，但本地不该再往一个卸载了的组件里写
  useEffect(
    () => () => {
      replyTimingRef.current?.finish('page_left');
      observationRef.current?.unavailable('page_left');
      requestRef.current = null;
      cancelRef.current = null;
      abortRef.current?.abort();
    },
    []
  );

  const messages = useMemo(
    () => mergeStreamingMessages(persistedMessages, streaming, sessionId),
    [persistedMessages, sessionId, streaming]
  );
  const messagesRef = useRef(messages);
  messagesRef.current = messages;
  useEffect(() => {
    const pending = pendingRef.current;
    const terminal =
      pending?.sessionId === sessionId
        ? findPendingTurnMessage(persistedMessages, pending)
        : undefined;
    if (
      requestRef.current &&
      !cancelRef.current &&
      streaming &&
      !streaming.status &&
      streaming.requestId === pending?.requestId &&
      terminal &&
      terminal.request_id === pending?.requestId &&
      terminal.revision === pending?.revision &&
      terminal.status !== 'streaming'
    ) {
      // The durable terminal owns this exact request even if SSE never sends EOF.
      // Revoke local ownership before abort so old callbacks cannot touch the next turn.
      const controller = abortRef.current;
      requestRef.current = null;
      pendingRef.current = null;
      abortRef.current = null;
      const status = terminal.status;
      setStreaming((current) => {
        if (!current || current.requestId !== terminal.request_id) return current;
        return current.text.length > terminal.content.length
          ? { ...current, status }
          : dropCurrentStreamingTurn(current);
      });
      setStreamError((current) => {
        if (current === CONVERSATION_RECOVERING_MESSAGE) return null;
        if (current !== CONVERSATION_SLOW_NETWORK_MESSAGE) return current;
        // The durable terminal is the server's verdict on a turn that looked merely slow.
        return status === 'complete' ? null : FIRST_TOKEN_RETRY_MESSAGE;
      });
      controller?.abort();
      return;
    }
    setStreaming((current) => prunePersistedStreamingTurns(current, persistedMessages, sessionId));
  }, [persistedMessages, sessionId, streaming]);

  useLayoutEffect(() => {
    const observation = observationRef.current;
    if (!observation) return;
    const isMatch = (message: ChatMessage) =>
      message.role === 'assistant' &&
      message.session_id === sessionId &&
      message.request_id === observation.identity.requestId &&
      (observation.identity.assistantMessageId === null ||
        (message.id === observation.identity.assistantMessageId &&
          message.revision === observation.identity.revision));
    const tail = messages.at(-1);
    const committed = tail && isMatch(tail) ? tail : messages.find(isMatch);
    if (!committed) return;
    observation.identify(committed.id, committed.revision);
    const hasToken = Boolean(
      committed.content.trim() ||
      (observation.thinkingEnabled && thinkingByMessage[messageThinkingKey(committed)]?.trim())
    );
    if (hasToken) {
      observation.received('commit');
      const at = performance.now();
      if (observation.committed(observation.identity, at)) {
        reportChatLatency('chat.first_token.duration', at - observation.startedAt, {
          character_id: characterId,
        });
      }
      // A recovered late reply can replace the retry hint, but cannot rewrite its timeout.
      setStreamError(null);
    } else if (committed.status !== 'streaming') {
      if (committed.finish_reason === 'timeout') observation.deadlineFailed('server_timeout');
      else observation.unavailable('upstream_error');
    }
    // Success means the complete matching revision has actually committed to
    // React, not merely SSE done or a query invalidation resolving. Failed and
    // interrupted durable messages remain separate terminal samples.
    const replyTiming = replyTimingRef.current;
    if (
      committed.status !== 'streaming' &&
      replyTiming &&
      replyTiming.requestId === committed.request_id
    ) {
      replyTiming.finish(
        committed.finish_reason === 'timeout'
          ? 'timed_out'
          : committed.status === 'complete' && !hasToken
            ? 'failed'
            : committed.status
      );
    }
  }, [messages, sessionId, thinkingByMessage, characterId]);

  const serverBusy = persistedMessages.some((message) => message.status === 'streaming');
  const activeStreaming = streaming?.status ? null : streaming;
  const generating = activeStreaming !== null || serverBusy || cancelling;
  const lastMessage = messages.at(-1);
  const lastThinking = lastMessage ? thinkingByMessage[messageThinkingKey(lastMessage)] : undefined;
  const replyProgressKey = activeStreaming
    ? `local:${activeStreaming.assistantMessageId ?? 'waiting'}:${activeStreaming.text.length}:${lastThinking?.length ?? 0}`
    : serverBusy && lastMessage?.status === 'streaming'
      ? `server:${lastMessage.id}:${lastMessage.content.length}`
      : null;

  const isWaitingForProgress = Boolean(replyProgressKey);
  const progressRef = useRef<{ key: string | null; at: number }>({ key: null, at: 0 });
  if (progressRef.current.key !== replyProgressKey) {
    progressRef.current = { key: replyProgressKey, at: replyProgressKey ? Date.now() : 0 };
  }
  useEffect(() => setReplyStalled(false), [replyProgressKey]);
  useEffect(() => {
    if (!isWaitingForProgress) return;
    let timer = 0;
    const schedule = (delayMs: number) => {
      timer = window.setTimeout(() => {
        const remaining = REPLY_STALLED_NOTICE_MS - (Date.now() - progressRef.current.at);
        if (remaining > 0) return schedule(remaining);
        setReplyStalled(true);
        const pending = pendingRef.current;
        if (
          !requestRef.current ||
          cancelRef.current ||
          !pending ||
          pending.unaccepted ||
          pending.sessionId !== sessionRef.current ||
          serverBusy ||
          document.visibilityState !== 'visible' ||
          recoveryProbeRef.current === pending.requestId
        )
          return;
        recoveryProbeRef.current = pending.requestId;
        void queryClient
          .fetchQuery({
            queryKey: conversationKeys.detail(pending.sessionId),
            queryFn: ({ signal }) => fetchConversationDetail(pending.sessionId, 5_000, signal),
            staleTime: 0,
            retry: false,
          })
          .catch(() => undefined);
      }, delayMs);
    };
    schedule(REPLY_STALLED_NOTICE_MS);
    return () => window.clearTimeout(timer);
  }, [isWaitingForProgress, serverBusy, queryClient]);

  const canRegenerate =
    !generating &&
    !serverBusy &&
    lastMessage?.role === 'assistant' &&
    lastMessage.turn_index > 0 &&
    !messages.some(
      (message) =>
        message.turn_index === lastMessage.turn_index && message.role === 'user' && message.deleted
    );

  const restoreDraft = useCallback(
    (input: { mode: 'send' | 'regenerate'; content?: string }) => {
      if (input.mode !== 'send' || !input.content) return;
      onRestoreSendContent(input.content);
    },
    [onRestoreSendContent]
  );

  const handleTurnFailure = useCallback(
    async (
      error: unknown,
      input: { mode: 'send' | 'regenerate'; content?: string },
      isCurrent: () => boolean,
      preservePartial = false
    ): Promise<void> => {
      const aborted = error instanceof Error && error.name === 'AbortError';

      // 无论怎么收场，后端都已经在写这一轮了，落库态必须重新拉一次
      // The final SSE batch can contain text and an error together. Keep that
      // text in the message state; a later matching server snapshot takes over.
      setStreaming((current) =>
        preservePartial && current
          ? { ...current, status: 'interrupted' }
          : dropCurrentStreamingTurn(current)
      );
      if (sessionId) {
        void queryClient.invalidateQueries({ queryKey: conversationKeys.detail(sessionId) });
      }
      if (aborted) return;

      if (!(error instanceof ConversationStreamError) || error.recoverable) {
        setStreamError(CONVERSATION_RECOVERING_MESSAGE);
        return;
      }

      if (
        !pendingRef.current?.assistantMessageId &&
        (isInsufficientCreditsError(error) || UNACCEPTED_TURN_CODES.has(error.code ?? ''))
      ) {
        if (pendingRef.current) pendingRef.current.unaccepted = true;
      }

      if (isInsufficientCreditsError(error)) {
        void redirectToRecharge(router, {
          returnTo,
          requiredCredits: requiredCreditsFromError(error),
        });
        restoreDraft(input);
        return;
      }

      switch (error.code) {
        case 'VIP_REQUIRED':
          router.push('/vip');
          restoreDraft(input);
          return;
        case 'MAIN_CREDITS_INSUFFICIENT':
        case 'TOTAL_CREDITS_INSUFFICIENT':
          void redirectToRecharge(router, {
            returnTo,
            requiredCredits: requiredCreditsFromError(error),
          });
          restoreDraft(input);
          return;
        case 'session_not_found':
          onSessionGone();
          setStreamError('这段对话已不存在，已为你开启新的对话');
          restoreDraft(input);
          return;
        case 'character_not_found':
          setStreamError('这个角色已下架');
          window.setTimeout(goBack, 1_200);
          return;
        case 'session_busy':
          setStreamError('上一条还在生成，请稍候');
          restoreDraft(input);
          return;
        case 'regenerate_not_allowed':
          setStreamError('这条回复不能重新生成了');
          return;
        case 'guest_turn_limit':
        case 'guest_chat_unavailable':
          rejectGuestTurn(error, input.content, { characterId, sessionId, setStreamError });
          restoreDraft(input);
          return;
        default:
          setStreamError(error.message || '生成失败，请重试');
          if (error.code === 'upstream_error' || error.status === 408 || error.status >= 500) {
            // 断流/本地超时不等于后端没接单；把已入库输入放回 composer 会诱发重复发送。
            // 只有明确的 HTTP 拒绝且有界回查未发现本轮消息时才恢复草稿。
            if (
              error.status >= 400 &&
              error.status !== 408 &&
              error.status !== 504 &&
              !pendingRef.current?.assistantMessageId &&
              sessionId
            ) {
              try {
                const pending = pendingRef.current;
                const detail = await queryClient.fetchQuery({
                  queryKey: conversationKeys.detail(sessionId),
                  queryFn: ({ signal }) => fetchConversationDetail(sessionId, 10_000, signal),
                  staleTime: 0,
                  retry: false,
                });
                if (!isCurrent()) return;
                const found = pending && findPendingTurnMessage(detail.messages, pending);
                if (found) observationRef.current?.identify(found.id, found.revision);
                if (pending && !found) {
                  pending.unaccepted = true;
                  restoreDraft(input);
                }
              } catch {
                // 无法确认时保留服务端状态，不提供可能重复的发送草稿。
              }
            }
            return;
          }
          restoreDraft(input);
      }
    },
    [characterId, goBack, onSessionGone, queryClient, restoreDraft, returnTo, router, sessionId]
  );

  const runTurn = useCallback(
    async (input: { mode: 'send' | 'regenerate'; content?: string }) => {
      if (!sessionId || requestRef.current || cancelRef.current || serverBusy) return;
      const requestId = createConversationRequestId();
      replyTimingRef.current?.finish('superseded');
      const replyTiming = new RoleplayReplyTiming(requestId, input.mode, (durationMs, outcome) => {
        reportChatLatency('chat.full_reply.duration', durationMs, {
          character_id: characterId,
          action: input.mode,
          outcome,
        });
      });
      replyTimingRef.current = replyTiming;
      observationRef.current?.unavailable('superseded');
      const observation = new FirstTokenObservation(
        { requestId, assistantMessageId: null, revision: 0 },
        firstTokenDeadlineMs,
        (body) => {
          void reportConversationFirstToken(sessionId, body);
        },
        () => {
          if (observationRef.current !== observation) return;
          // This clock includes the user's own network. The server owns the verdict:
          // only its failure offers a retry, so a reply on its way is never called failed.
          setStreamError(CONVERSATION_SLOW_NETWORK_MESSAGE);
        },
        thinkingEnabled,
        input.mode,
        selectedModelId ?? 'unknown'
      );
      observationRef.current = observation;
      const request = Symbol('turn');
      requestRef.current = request;
      const isCurrent = () => requestRef.current === request && sessionRef.current === sessionId;
      const last = messagesRef.current.at(-1);
      pendingRef.current = {
        sessionId,
        turnIndex: input.mode === 'send' ? (last?.turn_index ?? 0) + 1 : (last?.turn_index ?? 1),
        revision: input.mode === 'send' ? 0 : (last?.revision ?? 0) + 1,
        assistantMessageId: null,
        requestId,
      };

      const controller = new AbortController();
      abortRef.current = controller;
      setStreamError(null);

      const optimisticUser: ChatMessage | null =
        input.mode === 'send' && input.content !== undefined
          ? {
              id: `local:${Date.now()}`,
              session_id: sessionId,
              turn_index: Number.MAX_SAFE_INTEGER,
              role: 'user',
              revision: 0,
              content: input.content,
              status: 'complete',
              error_code: null,
              finish_reason: null,
              model_id: null,
              created_at: new Date().toISOString(),
            }
          : null;

      // 发送动作的反馈是「用户消息出现在列表」；这里测的是界面是否被卡住，网络耗时另有请求指标。
      const sendAction = input.mode === 'send' ? startAction('send_message') : null;
      const pendingTurn = pendingRef.current;
      setStreaming((current) => ({
        retained: [
          ...(current?.retained ?? []),
          ...(current?.status ? [{ ...current, retained: undefined }] : []),
        ],
        mode: input.mode,
        requestId,
        userMessage: optimisticUser,
        assistantMessageId: null,
        turnIndex: pendingTurn.turnIndex,
        revision: pendingTurn.revision,
        text: '',
        postprocessVersion: null,
      }));
      if (sendAction) feedbackAfterPaint(sendAction);

      let assistantMessageId: string | null = null;
      let assistantRevision = pendingRef.current.revision;
      const thinkingKey = (id: string) =>
        messageThinkingKey({ session_id: sessionId, id, revision: assistantRevision });
      let settledStatus: ChatMessageStatus | null = null;
      // 这一轮收不收思考过程：开关开着，或服务端 start 说要显示（畅聊免费模型关不掉思考）
      let revealThisTurn = thinkingEnabled;
      let turnModelId = selectedModelId;
      let thinkingIgnoredReported = false;

      try {
        await streamConversationTurn({
          sessionId,
          requestId,
          thinkingEnabled,
          content: input.content,
          creatorTest: creatorTestRef.current?.(),
          signal: controller.signal,
          onDispatched: (url) => observation.dispatched(url, connectionVerifiedAgeMs()),
          onFirstDeltaReceived: () => {
            if (isCurrent()) observation.received();
          },
          onStart: (event) => {
            if (!isCurrent()) return;
            pendingRef.current = {
              sessionId,
              turnIndex: event.turn_index,
              revision: event.revision,
              assistantMessageId: event.assistant_message_id,
              requestId,
            };
            assistantMessageId = event.assistant_message_id;
            turnModelId = event.requested_model_id ?? turnModelId;
            if (event.thinking_enabled === true) {
              revealThisTurn = true;
              observation.thinkingEnabled = true;
            }
            observation.started(event.server_elapsed_ms);
            observation.identify(
              event.assistant_message_id,
              event.revision,
              event.first_token_deadline_ms,
              event.requested_model_id,
              event.fallback_trigger_ms
            );
            assistantRevision = event.revision;
            setStreaming((current) => (current ? applyStreamStart(current, event) : current));
            if (event.free_zone_switch) {
              setFreeZoneSwitchNotice({
                messageId: event.assistant_message_id,
                text: freeZoneSwitchNoticeText(event.free_zone_switch),
              });
              // 后端已经把选择换掉了，面板和顶栏跟着刷新
              void queryClient.invalidateQueries({ queryKey: modelCatalogKeys.detail });
            }
          },
          onDelta: (text) => {
            if (!isCurrent()) return;
            setStreaming((current) => (current ? appendStreamText(current, text) : current));
          },
          onReasoning: (text) => {
            if (!isCurrent() || !revealThisTurn || !assistantMessageId || !text) return;
            if (!thinkingEnabled && !thinkingIgnoredReported) {
              thinkingIgnoredReported = true;
              thinkingIgnoredRef.current?.(turnModelId ?? 'unknown');
            }
            const key = thinkingKey(assistantMessageId);
            setThinkingState((current) =>
              updateSessionThinking(current, sessionId, (m) => appendMessageThinking(m, key, text))
            );
          },
          onReset: () => {
            if (!isCurrent()) return;
            setStreaming((current) => (current ? resetStreamText(current) : current));
            if (!assistantMessageId) return;
            const key = thinkingKey(assistantMessageId);
            setThinkingState((current) =>
              updateSessionThinking(current, sessionId, (m) => clearMessageThinking(m, key))
            );
          },
          onDone: (event) => {
            if (!isCurrent()) return;
            assistantMessageId = event.assistant_message_id;
            settledStatus = event.status;
            setStreaming((current) =>
              current
                ? { ...current, status: event.status === 'streaming' ? undefined : event.status }
                : current
            );
            if (event.status !== 'complete' && !observation.hasReceivedToken) {
              observation.unavailable('upstream_error');
            }
          },
        });

        if (!isCurrent()) return;
        // 先等落库态回来再撤临时态，顺序反过来中间会闪一帧空白
        await queryClient.invalidateQueries({ queryKey: conversationKeys.detail(sessionId) });
        if (!isCurrent()) return;
        pendingRef.current = null;
        // A fast invalidation can resolve against a stale snapshot. The final
        // batch stays until the matching durable response actually takes over.
        if (!settledStatus) setStreaming(dropCurrentStreamingTurn);
        void queryClient.invalidateQueries({ queryKey: paymentKeys.wallet() });
      } catch (error) {
        if (!isCurrent()) return;
        const aborted = error instanceof Error && error.name === 'AbortError';
        if (!aborted) {
          if (
            error instanceof ConversationStreamError &&
            !error.recoverable &&
            !observation.hasReceivedToken
          ) {
            const timedOut = [
              'first_token_timeout',
              'fallback_first_token_timeout',
              'primary_first_token_timeout',
            ].includes(error.code ?? '');
            replyTiming.finish(
              timedOut
                ? 'timed_out'
                : error.status >= 400 && error.status < 500 && !assistantMessageId
                  ? 'rejected'
                  : 'failed'
            );
          } else {
            replyTiming.recovering();
          }
        }
        // Reception is not success: let the retained batch's React commit decide
        // delivery, with the original absolute deadline still running.
        if (error instanceof ConversationStreamError && !observation.hasReceivedToken) {
          if (error.code === 'first_token_timeout') observation.deadlineFailed('server_timeout');
          if (error.code === 'fallback_first_token_timeout')
            observation.deadlineFailed('fallback_timeout');
          if (error.code === 'primary_first_token_timeout')
            observation.deadlineFailed('primary_timeout');
        }
        if (
          error instanceof ConversationStreamError &&
          !error.recoverable &&
          !observation.hasReceivedToken
        ) {
          // Known pre-admission rejections are separate from accepted service results.
          observation.unavailable(
            'upstream_error',
            [400, 401, 402, 403, 404, 409, 422, 429].includes(error.status) &&
              !pendingRef.current?.assistantMessageId
              ? 'rejected'
              : undefined
          );
        }
        await handleTurnFailure(error, input, isCurrent, !aborted && observation.hasReceivedToken);
        // Keep rolling-deploy compatibility with an old backend that may still hard-timeout.
        if (
          error instanceof ConversationStreamError &&
          [
            'first_token_timeout',
            'fallback_first_token_timeout',
            'primary_first_token_timeout',
          ].includes(error.code ?? '') &&
          isCurrent()
        )
          setStreamError(FIRST_TOKEN_RETRY_MESSAGE);
      } finally {
        // Resource timing appears only after the response has fully ended.
        window.setTimeout(() => observation.reportNetwork(), NETWORK_REPORT_DELAY_MS);
        if (!isCurrent()) return;
        const serverFailed =
          settledStatus && settledStatus !== 'complete' && !observation.hasReceivedToken;
        setStreamError((current) =>
          current === CONVERSATION_SLOW_NETWORK_MESSAGE
            ? serverFailed
              ? FIRST_TOKEN_RETRY_MESSAGE
              : null
            : current
        );
        requestRef.current = null;
        if (abortRef.current === controller) abortRef.current = null;
      }
    },
    [
      characterId,
      firstTokenDeadlineMs,
      handleTurnFailure,
      queryClient,
      selectedModelId,
      thinkingEnabled,
      serverBusy,
      sessionId,
    ]
  );

  const abort = useCallback(
    async (reason?: 'first_token_timeout') => {
      if (!sessionId || cancelRef.current) return;
      if (!reason) {
        replyTimingRef.current?.finish('cancelled');
        observationRef.current?.unavailable('cancelled');
      }
      const cancellation = Symbol('cancel');
      cancelRef.current = cancellation;
      setCancelling(true);
      setStreamError(reason ? FIRST_TOKEN_RETRY_MESSAGE : null);
      const isCurrent = () =>
        cancelRef.current === cancellation && sessionRef.current === sessionId;
      try {
        const pending = pendingRef.current?.sessionId === sessionId ? pendingRef.current : null;
        let message = pending
          ? findPendingTurnMessage(persistedMessages, pending)
          : persistedMessages.find(
              (item) => item.role === 'assistant' && item.status === 'streaming'
            );
        let assistantMessageId = pending?.assistantMessageId ?? message?.id;
        // 保留一次点击的取消意图，覆盖开轮/取消 RPC 的确认延迟；总发现等待最多 30 秒。
        const discoveryDeadline = Date.now() + CANCEL_DISCOVERY_DEADLINE_MS;
        while (!assistantMessageId && pending && Date.now() < discoveryDeadline) {
          if (!isCurrent()) return;
          if (pending.unaccepted) {
            // 明确拒绝且未开轮时无可取消的服务端消息，恢复原输入并结束等待。
            if (streaming?.mode === 'send' && streaming.userMessage)
              onRestoreSendContent(streaming.userMessage.content);
            setStreaming(dropCurrentStreamingTurn);
            setStreamError('本次回复未开始，原消息已保留');
            return;
          }
          assistantMessageId = pendingRef.current?.assistantMessageId ?? undefined;
          if (assistantMessageId) break;
          const remaining = discoveryDeadline - Date.now();
          let timer: ReturnType<typeof setTimeout> | undefined;
          let detail: GetConversationData;
          try {
            detail = await Promise.race([
              queryClient.fetchQuery({
                queryKey: conversationKeys.detail(sessionId),
                queryFn: ({ signal }) =>
                  fetchConversationDetail(sessionId, Math.min(10_000, remaining), signal),
                staleTime: 0,
                retry: false,
              }),
              new Promise<never>((_resolve, reject) => {
                timer = setTimeout(
                  () => reject(new Error('这次回复还没确认好，稍后再点停止')),
                  remaining
                );
              }),
            ]).finally(() => clearTimeout(timer));
          } catch (error) {
            if (!isCurrent()) return;
            if (
              error instanceof ApiClientError &&
              error.status >= 400 &&
              error.status < 500 &&
              error.status !== 408 &&
              error.status !== 429
            )
              throw error;
            assistantMessageId = pendingRef.current?.assistantMessageId ?? undefined;
            if (assistantMessageId) break;
            if (Date.now() >= discoveryDeadline) break;
            await new Promise((resolve) =>
              window.setTimeout(resolve, Math.min(1_000, discoveryDeadline - Date.now()))
            );
            continue;
          }
          if (!isCurrent()) return;
          message = findPendingTurnMessage(detail.messages, pending);
          assistantMessageId = pendingRef.current?.assistantMessageId ?? message?.id;
          if (message && !pending.unaccepted) {
            const discovered = message;
            pending.assistantMessageId = discovered.id;
            setStreaming((current) =>
              current
                ? {
                    ...current,
                    assistantMessageId: discovered.id,
                    turnIndex: discovered.turn_index,
                    revision: discovered.revision,
                    userMessage: current.userMessage
                      ? (detail.messages.find(
                          (item) =>
                            item.role === 'user' && item.turn_index === discovered.turn_index
                        ) ?? current.userMessage)
                      : null,
                  }
                : current
            );
          }
          if (!assistantMessageId && Date.now() < discoveryDeadline)
            await new Promise((resolve) =>
              window.setTimeout(resolve, Math.min(500, discoveryDeadline - Date.now()))
            );
        }
        if (!isCurrent()) return;
        if (pending?.unaccepted) {
          if (streaming?.mode === 'send' && streaming.userMessage)
            onRestoreSendContent(streaming.userMessage.content);
          setStreaming(dropCurrentStreamingTurn);
          setStreamError('本次回复未开始，原消息已保留');
          return;
        }
        if (!assistantMessageId) throw new Error('这次回复还没确认好，稍后再点停止');
        if (message) observationRef.current?.identify(assistantMessageId, message.revision);
        const result = await cancelTurn({
          sessionId,
          assistantMessageId,
          reason: reason ?? 'user_stop',
        });
        observationRef.current?.identify(result.message.id, result.message.revision);
        if (!isCurrent()) return;
        if (result.message.status === 'streaming') throw new Error('本次回复仍在生成，请重试取消');
        const optimisticUser = streaming?.userMessage;
        queryClient.setQueryData<GetConversationData>(
          conversationKeys.detail(sessionId),
          (detail) => {
            if (!detail) return detail;
            if (
              detail.messages.some(
                (item) =>
                  item.role === 'assistant' &&
                  item.turn_index === result.message.turn_index &&
                  item.revision > result.message.revision
              )
            )
              return detail;
            const rows = detail.messages.filter((item) => item.id !== result.message.id);
            if (
              optimisticUser &&
              !rows.some(
                (item) => item.role === 'user' && item.turn_index === result.message.turn_index
              )
            ) {
              rows.push({
                ...optimisticUser,
                id: `${result.message.id}:user`,
                turn_index: result.message.turn_index,
                revision: result.message.revision,
              });
            }
            rows.push(result.message);
            rows.sort(
              (left, right) =>
                left.turn_index - right.turn_index ||
                (left.role === right.role ? 0 : left.role === 'user' ? -1 : 1)
            );
            return { ...detail, messages: rows };
          }
        );
        // 只有服务端确认终态才撤本地占位；隔离旧 stream 的 finally 和 delta。
        requestRef.current = null;
        pendingRef.current = null;
        abortRef.current?.abort();
        abortRef.current = null;
        setStreaming(dropCurrentStreamingTurn);
        void queryClient.invalidateQueries({ queryKey: paymentKeys.wallet() });
      } catch (error) {
        if (isCurrent())
          setStreamError(error instanceof Error ? error.message : '取消失败，请重试');
      } finally {
        if (isCurrent()) {
          cancelRef.current = null;
          setCancelling(false);
        }
      }
    },
    [
      cancelTurn,
      characterId,
      persistedMessages,
      onRestoreSendContent,
      queryClient,
      sessionId,
      streaming,
    ]
  );

  return {
    abort,
    canRegenerate,
    cancelling,
    generating,
    lastMessage,
    messages,
    freeZoneSwitchNotice: freeZoneSwitchNotice ?? undefined,
    replyStalled,
    runTurn,
    serverBusy,
    setStreamError,
    streamError,
    streaming: activeStreaming,
    thinkingByMessage,
  };
}
