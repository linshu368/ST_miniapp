'use client';

import { useMemo } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { emptyCardModContent, type AdvancedImageSlot, type CardMod } from '@miniapp/shared';
import { useEditorSession } from '@/components/advanced-editor/use-editor-session';
import type { EditorApi } from '@/lib/advanced-card/editor-session';
import {
  cardModKeys,
  createCardMod,
  fetchCardMod,
  saveCardMod,
  transferCardModImage,
} from '@/lib/api/card-mods';
import { cardModEditorPath, type ModEditorEntry } from './paths';

const API: EditorApi<CardMod> = {
  create: async (id) => (await createCardMod(id)).mod,
  save: async (id, revision, content) => (await saveCardMod(id, revision, content)).mod,
  fetch: async (id) => (await fetchCardMod(id)).mod,
};

const IMAGE_NAMES = { background_desktop: '桌面背景', background_mobile: '移动背景' };

/** 编辑内容的部分和大世界卡是同一套，见 use-editor-session.ts。 */
export function useCardModEditor(id: string, latest: CardMod | null, entry: ModEditorEntry) {
  const client = useQueryClient();
  const editor = useEditorSession<CardMod>(id, latest, {
    api: API,
    blank: emptyCardModContent,
    onSaved: (mod) => {
      client.setQueryData(cardModKeys.detail(id), { mod });
      void client.invalidateQueries({ queryKey: cardModKeys.library(), refetchType: 'none' });
    },
  });
  // 去生图页再回来，还要记得是从哪段对话来的
  const returnPath = cardModEditorPath(id, { chat: entry.chat, onlyThisCard: entry.onlyThisCard });
  return useMemo(() => {
    const { background_desktop, background_mobile } = editor.content.display;
    return {
      ...editor,
      images: { background_desktop, background_mobile },
      imageNames: IMAGE_NAMES,
      setImage: (slot: AdvancedImageSlot, ref: string) => editor.patchDisplay({ [slot]: ref }),
      transferImage: transferCardModImage,
      returnPath,
    };
  }, [editor, returnPath]);
}

export type CardModEditorModel = ReturnType<typeof useCardModEditor>;
