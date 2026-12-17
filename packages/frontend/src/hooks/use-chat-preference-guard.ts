'use client';

import { useCallback } from 'react';
import { useIsMutating, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { modelCatalogKeys } from '@/lib/api/models';

export const CHAT_PREFERENCES_SAVING = '模型或设置正在保存，请稍后再发送';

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
 * 只有切换模型（涉及计费档位与余额预检）才短暂拦一下发送；
 * 自定义偏好、回复风格、人设与补充设定全部走前端乐观更新 + 纯后台静默落库，
 * 绝不把主对话输入框置为 disabled，也不阻塞用户当前轮次发消息。
 */
export function hasPendingChatPreferences(client: QueryClient): boolean {
  return client.isMutating({ mutationKey: modelCatalogKeys.select }) > 0;
}

type TurnInput = { mode: 'send' | 'regenerate'; content?: string };

export function useChatPreferenceGuard(dispatch: (input: TurnInput) => Promise<void>) {
  const client = useQueryClient();
  const modelWrites = useIsMutating({ mutationKey: modelCatalogKeys.select });
  const canDispatch = useCallback(() => {
    return !hasPendingChatPreferences(client);
  }, [client]);
  const runTurn = useCallback(
    async (input: TurnInput) => {
      if (!canDispatch()) return;
      if (hasDirtyPreferenceDrafts()) {
        // 顺手触发未满防抖时间的草稿后台落库，不 await，保证当轮发消息 0 等待
        void flushPendingPreferenceDrafts();
      }
      await dispatch(input);
    },
    [canDispatch, dispatch]
  );
  return {
    saving: modelWrites > 0,
    canDispatch,
    runTurn,
  };
}
