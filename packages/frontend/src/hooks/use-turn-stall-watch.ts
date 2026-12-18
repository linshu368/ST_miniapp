'use client';

import { useEffect, useRef, type MutableRefObject } from 'react';
import type { QueryClient } from '@tanstack/react-query';

import { conversationKeys, fetchConversationDetail } from '@/lib/api/conversations';

interface PendingTurnLike {
  sessionId: string;
  requestId: string;
  unaccepted?: boolean;
}

interface TurnStallWatchOptions {
  replyProgressKey: string | null;
  stallMs: number;
  serverBusy: boolean;
  queryClient: QueryClient;
  requestRef: MutableRefObject<symbol | null>;
  cancelRef: MutableRefObject<symbol | null>;
  pendingRef: MutableRefObject<PendingTurnLike | null>;
  sessionRef: MutableRefObject<string | null>;
  recoveryProbeRef: MutableRefObject<string | null>;
  onStalledChange: (stalled: boolean) => void;
}

/**
 * 仅在流式活跃期间维持单个自调度 setTimeout 检测停顿（替代每帧重建定时器），
 * 停顿超过 stallMs 后触发低干扰提示并执行一次有界详情探测。
 */
export function useTurnStallWatch({
  replyProgressKey,
  stallMs,
  serverBusy,
  queryClient,
  requestRef,
  cancelRef,
  pendingRef,
  sessionRef,
  recoveryProbeRef,
  onStalledChange,
}: TurnStallWatchOptions): void {
  const isWaiting = Boolean(replyProgressKey);
  const progressRef = useRef<{ key: string | null; at: number }>({ key: null, at: 0 });
  if (progressRef.current.key !== replyProgressKey) {
    progressRef.current = { key: replyProgressKey, at: replyProgressKey ? Date.now() : 0 };
  }

  useEffect(() => {
    onStalledChange(false);
  }, [replyProgressKey, onStalledChange]);

  useEffect(() => {
    if (!isWaiting) return;
    let timer = 0;
    const schedule = (delayMs: number) => {
      timer = window.setTimeout(() => {
        const remaining = stallMs - (Date.now() - progressRef.current.at);
        if (remaining > 0) return schedule(remaining);
        onStalledChange(true);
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
        ) {
          return;
        }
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
    schedule(stallMs);
    return () => window.clearTimeout(timer);
  }, [
    isWaiting,
    stallMs,
    serverBusy,
    queryClient,
    requestRef,
    cancelRef,
    pendingRef,
    sessionRef,
    recoveryProbeRef,
    onStalledChange,
  ]);
}
