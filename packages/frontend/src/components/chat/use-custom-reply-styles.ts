'use client';
import { useState } from 'react';
import { MAX_CUSTOM_REPLY_STYLES, type CustomReplyStyle } from '@miniapp/shared';
import { useCoalescedKeyedSave } from '@/hooks/use-coalesced-preference-save';
import { useGenerationConfigOverride } from '@/lib/api/generation-config';
import {
  isCustomReplyStyleLimitError,
  useCreateCustomReplyStyleMutation,
  useDeleteCustomReplyStyleMutation,
  useUpdateCustomReplyStyleMutation,
} from '@/lib/api/custom-reply-styles';

/** 'new' = 正在加新标签；其余是正在改的那个标签的 id */
export type CustomStyleEditing = 'new' | string | null;

export interface CustomStyleDraft {
  instructions: string;
  name: string;
}

/** 回复风格里「自己加的标签」：开关、加、改、删。数据都在 generation-config 缓存里。 */
export function useCustomReplyStyles(styles: CustomReplyStyle[]) {
  const create = useCreateCustomReplyStyleMutation();
  const edit = useUpdateCustomReplyStyleMutation();
  const toggleMutation = useUpdateCustomReplyStyleMutation();
  const remove = useDeleteCustomReplyStyleMutation();
  const override = useGenerationConfigOverride();
  const [editing, setEditing] = useState<CustomStyleEditing>(null);
  const [editorError, setEditorError] = useState<string | null>(null);

  const toggleSaver = useCoalescedKeyedSave<string, boolean>({
    onSave: async (id, enabled) => {
      try {
        await toggleMutation.mutateAsync({ id, request: { enabled } });
        return true;
      } catch {
        return false;
      }
    },
  });

  const editingStyle =
    editing && editing !== 'new' ? (styles.find((style) => style.id === editing) ?? null) : null;
  const editorOpen = editing === 'new' || editingStyle !== null;
  const full = styles.length >= MAX_CUSTOM_REPLY_STYLES;
  const editorPending = create.isPending || edit.isPending || remove.isPending;

  const openEditor = (target: 'new' | string) => {
    if (editorPending) return;
    setEditorError(null);
    setEditing((current) => (current === target ? null : target));
  };

  const closeEditor = () => {
    if (editorPending) return;
    setEditorError(null);
    setEditing(null);
  };

  const save = async (draft: CustomStyleDraft) => {
    const instructions = draft.instructions.trim();
    if (!instructions || editorPending) return;
    const name = draft.name.trim() || null;
    setEditorError(null);
    try {
      if (editingStyle) {
        await edit.mutateAsync({ id: editingStyle.id, request: { instructions, name } });
      } else {
        await create.mutateAsync({ instructions, name });
      }
      setEditing(null);
    } catch (error) {
      setEditorError(
        isCustomReplyStyleLimitError(error)
          ? `最多加 ${MAX_CUSTOM_REPLY_STYLES} 个`
          : '保存失败，请重试'
      );
    }
  };

  const deleteEditing = async () => {
    if (!editingStyle || editorPending) return;
    setEditorError(null);
    try {
      await remove.mutateAsync(editingStyle.id);
      setEditing(null);
    } catch {
      setEditorError('删除失败，请重试');
    }
  };

  const isEnabled = (style: CustomReplyStyle): boolean =>
    toggleSaver.hasOptimistic(style.id) ? Boolean(toggleSaver.optimistic[style.id]) : style.enabled;

  const toggle = (style: CustomReplyStyle) => {
    const next = !isEnabled(style);
    if (override) {
      override.setCustomStyleEnabled(style.id, next);
      return;
    }
    toggleSaver.save(style.id, next);
  };

  return {
    editing: editorOpen ? editing : null,
    editingStyle,
    editorError,
    editorPending,
    deletePending: remove.isPending,
    full,
    pendingToggles: toggleSaver.pending as Record<string, boolean>,
    failedToggles: toggleSaver.failed as Record<string, boolean>,
    isEnabled,
    openEditor,
    closeEditor,
    save,
    deleteEditing,
    toggle,
    /** 试聊里只能开关已有标签，不能加、改、删 */
    readOnly: override !== null,
  };
}

export type CustomReplyStylesModel = ReturnType<typeof useCustomReplyStyles>;
