'use client';

import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { AdvancedCard, AdvancedCardContent } from '@miniapp/shared';
import { AdvancedEditorSession } from '@/lib/advanced-card/editor-session';
import {
  advancedCardKeys,
  createAdvancedCard,
  fetchAdvancedCard,
  saveAdvancedCard,
} from '@/lib/api/advanced-cards';
import { creatorCharacterKeys } from '@/lib/api/creator-characters';
import { readLocal, writeLocal } from './local-settings';

const AUTO_SAVE_KEY = 'advanced-editor:auto-save';
const API = { create: createAdvancedCard, save: saveAdvancedCard, fetch: fetchAdvancedCard };

export function useAdvancedEditor(id: string, latest: AdvancedCard | null) {
  const client = useQueryClient();
  const [autoSave, setAutoSave] = useState(() => readLocal(AUTO_SAVE_KEY) !== 'off');
  const [session] = useState(
    () =>
      new AdvancedEditorSession(id, latest, API, autoSave, (card) => {
        client.setQueryData(advancedCardKeys.detail(id), { card });
        void client.invalidateQueries({
          queryKey: creatorCharacterKeys.list(),
          refetchType: 'none',
        });
      })
  );
  const state = useSyncExternalStore(session.subscribe, session.getState, session.getState);
  // 上传、转存后先用接口给的地址；存好以后服务端返回的地址里也会有
  const [addedUrls, setAddedUrls] = useState<Record<string, string>>({});

  useEffect(() => {
    if (latest) session.offer(latest);
  }, [latest, session]);

  // 切到后台、离开页面时马上存；断网没存上的，恢复联网后自动补存
  useEffect(() => {
    const save = () => void session.saveNow();
    const onVisibility = () => document.visibilityState === 'hidden' && save();
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', save);
    window.addEventListener('online', save);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', save);
      window.removeEventListener('online', save);
      save();
    };
  }, [session]);

  return useMemo(() => {
    const patch =
      <K extends 'info' | 'prompt' | 'display'>(key: K) =>
      (value: Partial<AdvancedCardContent[K]>) =>
        session.update((content) => ({ ...content, [key]: { ...content[key], ...value } }));
    return {
      ...state,
      id,
      session,
      autoSave,
      imageUrls: { ...addedUrls, ...state.card?.image_urls },
      update: session.update,
      flush: session.flush,
      patchInfo: patch('info'),
      patchPrompt: patch('prompt'),
      patchDisplay: patch('display'),
      addImageUrl: (assetId: string, url: string) =>
        setAddedUrls((current) => ({ ...current, [assetId]: url })),
      changeAutoSave: (on: boolean) => {
        setAutoSave(on);
        session.setAutoSave(on);
        writeLocal(AUTO_SAVE_KEY, on ? null : 'off');
      },
    };
  }, [state, id, session, autoSave, addedUrls]);
}

export type AdvancedEditorModel = ReturnType<typeof useAdvancedEditor>;
