'use client';

import { useQuery } from '@tanstack/react-query';
import { useEffect } from 'react';
import type { GetConversationData } from '@miniapp/shared';

import { ApiClientError } from '@/lib/api/client';
import { conversationKeys, fetchConversationDetail } from '@/lib/api/conversations';
import { isReplySettled } from '@/lib/background-reply/settle';
import { useBackgroundReplyStore, type BackgroundReply } from '@/stores/background-reply-store';

const POLL_MS = 2_000;
/** 后端 110 秒终止活跃生成、120 秒回收残留；过了这个点还没终态也叫用户回去看真实状态 */
const SETTLE_CAP_MS = 150_000;

/**
 * 盯一条离开时还没出结果的回复：与对话页共用同一个详情缓存，回去时直接是最新数据。
 * 只在页面可见时查；出结果或被清掉就卸载停止。
 */
export function ReplyWatcher({ reply }: { reply: BackgroundReply }) {
  const { sessionId, target, leftAt } = reply;
  const query = useQuery<GetConversationData>({
    queryKey: conversationKeys.detail(sessionId),
    queryFn: ({ signal }) => fetchConversationDetail(sessionId, 10_000, signal, 'background'),
    staleTime: 0,
    retry: 1,
    refetchInterval: POLL_MS,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: 'always',
  });

  useEffect(() => {
    if (query.data && isReplySettled(query.data.messages, sessionId, target)) {
      useBackgroundReplyStore.getState().markReady(sessionId);
    }
  }, [query.data, sessionId, target]);

  useEffect(() => {
    // 会话被删：没有可回去的地方
    if (query.error instanceof ApiClientError && query.error.status === 404) {
      useBackgroundReplyStore.getState().clear(sessionId);
    }
  }, [query.error, sessionId]);

  useEffect(() => {
    const timer = window.setTimeout(
      () => useBackgroundReplyStore.getState().markReady(sessionId),
      Math.max(0, SETTLE_CAP_MS - (Date.now() - leftAt))
    );
    return () => window.clearTimeout(timer);
  }, [leftAt, sessionId]);

  return null;
}
