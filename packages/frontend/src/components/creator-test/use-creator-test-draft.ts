'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { CharacterDraft } from '@miniapp/shared';
import { useCreatorCharacterQuery } from '@/lib/api/creator-characters';
import {
  initialCharacterEditorDraft,
  loadCharacterDraft,
  saveCharacterDraft,
  type CharacterDraftScope,
  type CharacterEditorDraft,
} from '@/components/creation/character-editor-draft';

const SAVE_DELAY_MS = 350;

/**
 * 试聊页上改的就是编辑页那份本机草稿（同一个键）：本机有就用本机的，没有就从服务端那份起头。
 * 改动防抖写回本机，切去编辑页、离开页面前 flush，编辑页一打开就是改过的；不写服务端、不动线上版本。
 */
export function useCreatorTestDraft(characterId: string) {
  const detail = useCreatorCharacterQuery(characterId);
  const character = detail.data?.character;
  const [value, setValue] = useState<CharacterEditorDraft | null>(null);
  const latest = useRef<CharacterEditorDraft | null>(null);
  const scope = useRef<CharacterDraftScope | null>(null);
  const unsaved = useRef(false);
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => {
    if (!character || latest.current) return;
    let cancelled = false;
    const target = { ownerId: character.owner_user_id, draftId: characterId, characterId };
    void loadCharacterDraft(target)
      .catch(() => null)
      .then((local) => {
        if (cancelled || latest.current) return;
        scope.current = target;
        latest.current = local ?? initialCharacterEditorDraft(character);
        setValue(latest.current);
      });
    return () => {
      cancelled = true;
    };
  }, [character, characterId]);

  const flush = useCallback(async () => {
    window.clearTimeout(timer.current);
    if (!unsaved.current || !latest.current || !scope.current) return true;
    unsaved.current = false;
    try {
      await saveCharacterDraft(scope.current, latest.current);
      return true;
    } catch {
      unsaved.current = true;
      return false;
    }
  }, []);

  const update = useCallback(
    (patch: Partial<CharacterDraft>) => {
      const current = latest.current;
      if (!current) return;
      latest.current = { ...current, draft: { ...current.draft, ...patch } };
      unsaved.current = true;
      setValue(latest.current);
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => void flush(), SAVE_DELAY_MS);
    },
    [flush]
  );

  useEffect(() => {
    const onHidden = () => {
      if (document.visibilityState === 'hidden') void flush();
    };
    const onLeave = () => void flush();
    document.addEventListener('visibilitychange', onHidden);
    window.addEventListener('pagehide', onLeave);
    return () => {
      document.removeEventListener('visibilitychange', onHidden);
      window.removeEventListener('pagehide', onLeave);
      void flush();
    };
  }, [flush]);

  return {
    detail,
    character,
    draft: value?.draft ?? null,
    /** 发消息、重写前读最新内容用：state 要等下一次渲染才更新 */
    latestDraft: () => latest.current?.draft ?? null,
    update,
    flush,
  };
}
