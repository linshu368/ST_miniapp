'use client';

import { useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  emptyCardModContent,
  type AdvancedImageSlot,
  type CardMod,
  type CardModContent,
  type CardModLibraryData,
} from '@miniapp/shared';
import { useEditorSession } from '@/components/advanced-editor/use-editor-session';
import {
  cardModKeys,
  createCardMod,
  fetchCardMod,
  saveCardMod,
  transferCardModImage,
  useCardModSaved,
} from '@/lib/api/card-mods';
import { newModTitle } from './mod-text';
import { cardModEditorPath, type ModEditorEntry } from './paths';

const IMAGE_NAMES = { background_desktop: '桌面背景', background_mobile: '移动背景' };

/** 编辑内容的部分和大世界卡是同一套，见 use-editor-session.ts。start 是新建时已经有的内容。 */
export function useCardModEditor(
  id: string,
  latest: CardMod | null,
  entry: ModEditorEntry,
  start?: Partial<CardModContent['prompt']>
) {
  const client = useQueryClient();
  // 新建的先起好名字：名称必填，但不该是玩家动手前的第一道坎
  const [blank] = useState(() => {
    const content = emptyCardModContent();
    const library = client.getQueryData<CardModLibraryData>(cardModKeys.library());
    content.info.title = newModTitle(library?.items.map(({ title }) => title) ?? []);
    Object.assign(content.prompt, start);
    return content;
  });
  const saved = useCardModSaved();
  const editor = useEditorSession<CardMod>(id, latest, {
    api: {
      create: async () => (await createCardMod(id, blank)).mod,
      save: async (_, revision, content) => (await saveCardMod(id, revision, content)).mod,
      fetch: async () => (await fetchCardMod(id)).mod,
    },
    blank: () => blank,
    onSaved: saved,
  });
  // 去生图页再回来，还要记得是从哪段对话来的
  const returnPath = cardModEditorPath(id, { chat: entry.chat, onlyThisCard: entry.onlyThisCard });
  return useMemo(() => {
    const { background_desktop, background_mobile } = editor.content.display;
    return {
      ...editor,
      /** 名字还是自动起的那个 */
      autoTitle: editor.content.info.title === blank.info.title,
      images: { background_desktop, background_mobile },
      imageNames: IMAGE_NAMES,
      setImage: (slot: AdvancedImageSlot, ref: string) => editor.patchDisplay({ [slot]: ref }),
      transferImage: transferCardModImage,
      returnPath,
    };
  }, [editor, blank, returnPath]);
}

export type CardModEditorModel = ReturnType<typeof useCardModEditor>;
