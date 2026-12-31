'use client';

import { forgetUnsavedCard } from '@/components/advanced-card/paths';
import { useMemo } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  emptyAdvancedCardContent,
  type AdvancedCard,
  type AdvancedImageSlot,
} from '@miniapp/shared';
import { advancedEditorPath } from '@/components/advanced-card/paths';
import type { EditorApi } from '@/lib/advanced-card/editor-session';
import {
  advancedCardKeys,
  createAdvancedCard,
  fetchAdvancedCard,
  saveAdvancedCard,
  transferAdvancedImage,
} from '@/lib/api/advanced-cards';
import { creatorCharacterKeys } from '@/lib/api/creator-characters';
import { useEditorSession } from './use-editor-session';

const API: EditorApi<AdvancedCard> = {
  create: async (id) => (await createAdvancedCard(id)).card,
  save: async (id, revision, content) => (await saveAdvancedCard(id, revision, content)).card,
  fetch: async (id) => (await fetchAdvancedCard(id)).card,
};

export function useAdvancedEditor(id: string, latest: AdvancedCard | null) {
  const client = useQueryClient();
  const editor = useEditorSession<AdvancedCard>(id, latest, {
    api: API,
    blank: emptyAdvancedCardContent,
    onSaved: (card) => {
      forgetUnsavedCard(id);
      client.setQueryData(advancedCardKeys.detail(id), { card });
      void client.invalidateQueries({ queryKey: creatorCharacterKeys.list(), refetchType: 'none' });
    },
  });
  return useMemo(() => {
    const { cover, background_desktop, background_mobile } = editor.content.display;
    return {
      ...editor,
      card: editor.item,
      images: { cover, background_desktop, background_mobile },
      setImage: (slot: AdvancedImageSlot, ref: string) => editor.patchDisplay({ [slot]: ref }),
      transferImage: (url: string) => transferAdvancedImage(id, url),
      returnPath: advancedEditorPath(id),
    };
  }, [editor, id]);
}

export type AdvancedEditorModel = ReturnType<typeof useAdvancedEditor>;
