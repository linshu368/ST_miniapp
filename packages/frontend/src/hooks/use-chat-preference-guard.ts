'use client';

import { useCallback } from 'react';
import { useIsMutating, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { characterPersonaKeys } from '@/lib/api/character-persona';
import { customReplyStyleKeys } from '@/lib/api/custom-reply-styles';
import { generationConfigKeys } from '@/lib/api/generation-config';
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

export function hasPendingChatPreferences(client: QueryClient): boolean {
  return (
    client.isMutating({ mutationKey: modelCatalogKeys.select }) > 0 ||
    client.isMutating({ mutationKey: generationConfigKeys.patch }) > 0 ||
    client.isMutating({ mutationKey: customReplyStyleKeys.write }) > 0 ||
    client.isMutating({ mutationKey: characterPersonaKeys.write }) > 0
  );
}

type TurnInput = { mode: 'send' | 'regenerate'; content?: string };

/** Drafts and delayed reads never block chat; only an actual preference write does. */
export function useChatPreferenceGuard(dispatch: (input: TurnInput) => Promise<void>) {
  const client = useQueryClient();
  const modelWrites = useIsMutating({ mutationKey: modelCatalogKeys.select });
  const settingWrites = useIsMutating({ mutationKey: generationConfigKeys.patch });
  const customStyleWrites = useIsMutating({ mutationKey: customReplyStyleKeys.write });
  const personaWrites = useIsMutating({ mutationKey: characterPersonaKeys.write });
  const canDispatch = useCallback(() => {
    // Check the cache synchronously too: a blur-triggered save can precede the next render.
    return !hasPendingChatPreferences(client);
  }, [client]);
  const runTurn = useCallback(
    async (input: TurnInput) => {
      if (!canDispatch()) return;
      if (hasDirtyPreferenceDrafts()) {
        await flushPendingPreferenceDrafts();
      }
      if (canDispatch()) await dispatch(input);
    },
    [canDispatch, dispatch]
  );
  return {
    saving: modelWrites + settingWrites + customStyleWrites + personaWrites > 0,
    canDispatch,
    runTurn,
  };
}
