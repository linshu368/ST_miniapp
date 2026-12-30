'use client';

import { useCallback, useRef } from 'react';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import {
  ADVANCED_STREAM_DEADLINE_MS,
  type ConversationTurnInput,
} from '@/lib/api/conversation-stream';
import { modelCatalogKeys } from '@/lib/api/models';

export interface PendingPreferenceDraftFlusher {
  isDirty: () => boolean;
  flush: () => Promise<boolean>;
}

const activeDraftFlushers = new Set<PendingPreferenceDraftFlusher>();

export function registerPreferenceDraftFlusher(flusher: PendingPreferenceDraftFlusher): () => void {
  activeDraftFlushers.add(flusher);
  return () => {
    activeDraftFlushers.delete(flusher);
  };
}

export function hasDirtyPreferenceDrafts(): boolean {
  for (const flusher of activeDraftFlushers) {
    if (flusher.isDirty()) return true;
  }
  return false;
}

export async function flushPendingPreferenceDrafts(): Promise<boolean> {
  const dirty = [...activeDraftFlushers].filter((flusher) => flusher.isDirty());
  if (dirty.length === 0) return true;
  const results = await Promise.all(dirty.map((flusher) => flusher.flush()));
  return results.every(Boolean);
}

/**
 * 只有切换模型会影响下一轮怎么生成（服务端按存好的模型出字、计费），所以发消息前要等它存完；
 * 切换本身在界面上立刻生效，自定义偏好、回复风格、人设与补充设定也都是前端先变、后台静默落库，
 * 一律不把输入框置灰，也不拦用户点发送。
 */
export function hasPendingChatPreferences(client: QueryClient): boolean {
  return client.isMutating({ mutationKey: modelCatalogKeys.select }) > 0;
}

/** 等在途的模型切换落定（成功或失败都放行）；请求自带 10 秒超时，不会一直等。 */
export function waitForModelSelection(client: QueryClient): Promise<void> {
  if (!hasPendingChatPreferences(client)) return Promise.resolve();
  return new Promise((resolve) => {
    const unsubscribe = client.getMutationCache().subscribe(() => {
      if (hasPendingChatPreferences(client)) return;
      unsubscribe();
      resolve();
    });
  });
}

/** advanced = 大世界卡：一轮写得更久，前端跟着多等 */
export function useChatPreferenceGuard(
  dispatch: (input: ConversationTurnInput) => Promise<void>,
  advanced = false
) {
  const client = useQueryClient();
  const lastContinued = useRef(false);
  const runTurn = useCallback(
    async (input: ConversationTurnInput) => {
      lastContinued.current = Boolean(input.continueReply);
      if (hasDirtyPreferenceDrafts()) {
        // 顺手触发未满防抖时间的草稿后台落库，不 await，保证当轮发消息 0 等待
        void flushPendingPreferenceDrafts();
      }
      await waitForModelSelection(client);
      await dispatch(advanced ? { ...input, deadlineMs: ADVANCED_STREAM_DEADLINE_MS } : input);
    },
    [client, dispatch, advanced]
  );
  /** 「再试一次」：上一次是续写就接着续写，不把已有的回复重写掉；其余都是重新生成这一轮 */
  const retry = useCallback(
    () =>
      runTurn({ mode: 'regenerate', ...(lastContinued.current ? { continueReply: true } : {}) }),
    [runTurn]
  );
  return { runTurn, retry };
}
