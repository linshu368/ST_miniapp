'use client';
import { useState } from 'react';
import { MAX_CUSTOM_REPLY_STYLES, type CustomReplyStyle } from '@miniapp/shared';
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

function hasOwn(record: Record<string, unknown>, key: string) {
  return Object.prototype.hasOwnProperty.call(record, key);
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
  const [pendingToggles, setPendingToggles] = useState<Record<string, boolean>>({});
  const [failedToggles, setFailedToggles] = useState<Record<string, boolean>>({});

  // 正在改的那个已经不在了（别的设备删掉）就收起编辑框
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

  const toggle = (style: CustomReplyStyle) => {
    if (hasOwn(pendingToggles, style.id)) return;
    const next = !style.enabled;
    if (override) {
      override.setCustomStyleEnabled(style.id, next);
      return;
    }
    setPendingToggles((current) => ({ ...current, [style.id]: next }));
    setFailedToggles((current) => ({ ...current, [style.id]: false }));
    // 用 mutateAsync 各自等结果：mutate 的单次回调在连点不同标签时只有最后一次会触发
    toggleMutation
      .mutateAsync({ id: style.id, request: { enabled: next } })
      .catch(() => setFailedToggles((current) => ({ ...current, [style.id]: true })))
      .finally(() =>
        setPendingToggles((current) => {
          const { [style.id]: _done, ...rest } = current;
          return rest;
        })
      );
  };

  return {
    editing: editorOpen ? editing : null,
    editingStyle,
    editorError,
    editorPending,
    deletePending: remove.isPending,
    full,
    pendingToggles,
    failedToggles,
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
