'use client';

import {
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MutableRefObject,
} from 'react';
import { GitBranch, Loader2, Pencil, Trash2 } from 'lucide-react';
import { CHAT_MESSAGE_EDIT_ROUNDS, type ChatMessage } from '@miniapp/shared';
import { useChangeChatMessageMutation } from '@/lib/api/conversations';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { ChatRoundDeleteContext } from './chat-message-editing';

export interface MessageMenuTarget {
  message: ChatMessage;
  editable: boolean;
  canBranch: boolean;
  branchPending: boolean;
}

const SAVE_FAILED_FALLBACK = '保存失败，内容已保留，请重试';

/**
 * 列表级单实例消息操作控制器：
 * 维护唯一一份 useChangeChatMessageMutation、菜单弹窗状态与当前行内编辑消息 ID，
 * 避免每条历史消息各挂一套 Dialog 与 mutation 实例。
 */
export function useChatMessageActions({
  messages,
  editDisabled,
  onEditingChange,
  onBranch,
}: {
  messages: readonly ChatMessage[];
  editDisabled: boolean;
  onEditingChange?: (editing: boolean) => void;
  onBranch?: (message: ChatMessage) => void;
}) {
  const [menuState, setMenuState] = useState<{
    messageId: string;
    mode: 'menu' | 'delete';
  } | null>(null);
  const [editingMessageId, setEditingMessageId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const mutation = useChangeChatMessageMutation();
  const refs = useRef({ pending: false, editDisabled, onBranch });
  refs.current = { pending: mutation.isPending, editDisabled, onBranch };

  const editing = editingMessageId !== null;
  useEffect(() => {
    if (!editing) return;
    onEditingChange?.(true);
    return () => onEditingChange?.(false);
  }, [editing, onEditingChange]);

  useResetStaleMessageActionTargets({
    messages,
    editingMessageId,
    menuMessageId: menuState?.messageId ?? null,
    onClearEditing: () => {
      setEditingMessageId(null);
      setError('');
    },
    onClearMenu: () => {
      setMenuState(null);
      setError('');
    },
  });

  const openMenu = useCallback((message: ChatMessage) => {
    if (refs.current.pending) return;
    setError('');
    setMenuState({ messageId: message.id, mode: 'menu' });
  }, []);
  const startInlineEdit = useCallback((message: ChatMessage) => {
    if (refs.current.pending) return;
    setError('');
    setMenuState(null);
    setEditingMessageId(message.id);
  }, []);
  const closeMenu = useCallback(() => {
    if (refs.current.pending) return;
    setMenuState(null);
    setError('');
  }, []);
  const setMenuMode = useCallback((mode: 'menu' | 'delete') => {
    setError('');
    setMenuState((current) => (current ? { ...current, mode } : null));
  }, []);
  const cancelInlineEdit = useCallback(() => {
    if (refs.current.pending) return;
    setEditingMessageId(null);
    setError('');
  }, []);
  const { submitEdit, confirmDelete } = useMessageChangeSubmit({
    mutation,
    refs,
    setError,
    setEditingMessageId,
    setMenuState,
  });
  const triggerBranch = useCallback((message: ChatMessage) => {
    setMenuState(null);
    refs.current.onBranch?.(message);
  }, []);

  return {
    menuState,
    editingMessageId,
    editing,
    pending: mutation.isPending,
    error,
    setError,
    openMenu,
    startInlineEdit,
    closeMenu,
    setMenuMode,
    cancelInlineEdit,
    submitEdit,
    confirmDelete,
    triggerBranch,
  };
}

function useMessageChangeSubmit({
  mutation,
  refs,
  setError,
  setEditingMessageId,
  setMenuState,
}: {
  mutation: ReturnType<typeof useChangeChatMessageMutation>;
  refs: MutableRefObject<{ pending: boolean; editDisabled: boolean }>;
  setError: (error: string) => void;
  setEditingMessageId: (id: string | null) => void;
  setMenuState: (state: { messageId: string; mode: 'menu' | 'delete' } | null) => void;
}) {
  const runChange = useCallback(
    async (
      message: ChatMessage,
      body: Parameters<typeof mutation.mutateAsync>[0]['body'],
      onDone: () => void
    ) => {
      if (refs.current.pending || refs.current.editDisabled) return false;
      setError('');
      try {
        await mutation.mutateAsync({ message, body });
        onDone();
        return true;
      } catch (failure) {
        setError(failure instanceof Error ? failure.message : SAVE_FAILED_FALLBACK);
        return false;
      }
    },
    [mutation, refs, setError]
  );
  const submitEdit = useCallback(
    (message: ChatMessage, content: string, expectedVersion: number, deleteFollowing = false) =>
      runChange(
        message,
        {
          action: 'edit',
          role: message.role,
          expected_version: expectedVersion,
          content,
          ...(deleteFollowing ? { delete_following: true } : {}),
        },
        () => setEditingMessageId(null)
      ),
    [runChange, setEditingMessageId]
  );
  const confirmDelete = useCallback(
    (message: ChatMessage) =>
      runChange(
        message,
        { action: 'delete', role: message.role, expected_version: message.edit_version ?? 0 },
        () => setMenuState(null)
      ),
    [runChange, setMenuState]
  );
  return { runChange, submitEdit, confirmDelete };
}

/** 会话刷新或目标消息进入流式/消失时自动复位，避免残留失效编辑态。 */
function useResetStaleMessageActionTargets({
  messages,
  editingMessageId,
  menuMessageId,
  onClearEditing,
  onClearMenu,
}: {
  messages: readonly ChatMessage[];
  editingMessageId: string | null;
  menuMessageId: string | null;
  onClearEditing: () => void;
  onClearMenu: () => void;
}) {
  const callbacksRef = useRef({ onClearEditing, onClearMenu });
  callbacksRef.current = { onClearEditing, onClearMenu };
  useEffect(() => {
    const isAlive = (id: string) =>
      messages.some((m) => m.id === id && !m.deleted && m.status !== 'streaming');
    if (editingMessageId && !isAlive(editingMessageId)) {
      callbacksRef.current.onClearEditing();
    }
    if (menuMessageId && !isAlive(menuMessageId)) {
      callbacksRef.current.onClearMenu();
    }
  }, [editingMessageId, menuMessageId, messages]);
}

export function useMessageListMenuTarget({
  menuMessageId,
  visibleMessages,
  latestTurn,
  canBranchMessage,
  branchingMessageId,
}: {
  menuMessageId: string | null;
  visibleMessages: readonly ChatMessage[];
  latestTurn: number;
  canBranchMessage?: (message: ChatMessage) => boolean;
  branchingMessageId?: string | null;
}): MessageMenuTarget | null {
  return useMemo(() => {
    if (!menuMessageId) return null;
    const message = visibleMessages.find((item) => item.id === menuMessageId);
    if (!message) return null;
    const editable =
      message.turn_index > 0 &&
      message.turn_index > latestTurn - CHAT_MESSAGE_EDIT_ROUNDS &&
      message.status !== 'streaming';
    return {
      message,
      editable,
      canBranch: Boolean(canBranchMessage?.(message)),
      branchPending: branchingMessageId === message.id,
    };
  }, [menuMessageId, visibleMessages, latestTurn, canBranchMessage, branchingMessageId]);
}

/** 列表级单实例 `···` 操作与删除确认弹窗，兼容试聊页 ChatRoundDeleteContext。 */
export function ChatMessageActionDialog({
  target,
  mode,
  disabled,
  pending,
  error,
  editing,
  onClose,
  onModeChange,
  onStartEdit,
  onBranch,
  onConfirmDelete,
}: {
  target: MessageMenuTarget | null;
  mode: 'menu' | 'delete' | null;
  disabled: boolean;
  pending: boolean;
  error: string;
  editing: boolean;
  onClose: () => void;
  onModeChange: (mode: 'menu' | 'delete') => void;
  onStartEdit: (message: ChatMessage) => void;
  onBranch: (message: ChatMessage) => void;
  onConfirmDelete: (message: ChatMessage) => void;
}) {
  const deleteRound = useContext(ChatRoundDeleteContext);
  const message = target?.message ?? null;
  const enabled = Boolean(target?.editable);
  const who = message?.role === 'user' ? '我的消息' : '角色回复';

  return (
    <Dialog
      open={Boolean(target && mode)}
      onOpenChange={(next) => {
        if (!next && !pending) onClose();
      }}
    >
      <DialogContent
        className="w-[calc(100%-2rem)] rounded-2xl border-border dark:border-white/10 bg-card p-5"
        showCloseButton={!pending}
        onCloseAutoFocus={(event) => {
          if (!editing) return;
          event.preventDefault();
          const editor = document.querySelector<HTMLTextAreaElement>(
            '[data-testid=message-inline-editor] textarea'
          );
          editor?.focus({ preventScroll: true });
          editor?.closest('[data-testid=message-inline-editor]')?.scrollIntoView({
            block: 'nearest',
          });
        }}
      >
        <DialogTitle className="text-base">{who}</DialogTitle>
        <DialogDescription className="sr-only">
          {enabled ? '只影响当前对话，其他分支会保留。' : '从这里开启另一条故事线，原对话会保留。'}
        </DialogDescription>
        {error ? (
          <p role="alert" className="text-xs text-destructive">
            {error}
          </p>
        ) : null}
        {message ? (
          <div className="grid gap-1">
            {enabled && message.role === 'user' ? (
              <Button
                variant="ghost"
                className="min-h-12 justify-start gap-3 rounded-xl"
                disabled={pending}
                onClick={() => onStartEdit(message)}
              >
                <Pencil className="size-4" aria-hidden />
                编辑消息
              </Button>
            ) : null}
            {target?.canBranch ? (
              <Button
                variant="ghost"
                className="h-auto min-h-14 justify-start gap-3 rounded-xl py-2"
                disabled={disabled || pending || target.branchPending}
                onClick={() => onBranch(message)}
              >
                <GitBranch className="size-4 shrink-0" aria-hidden />
                <span className="flex flex-col items-start gap-0.5">
                  <span>分支到新聊天</span>
                  <span className="text-[11px] font-normal text-muted-foreground">
                    从这一轮另开聊天，原对话保留
                  </span>
                </span>
              </Button>
            ) : null}
            {enabled ? (
              <MessageDeleteSection
                message={message}
                confirming={mode === 'delete'}
                disabled={disabled}
                pending={pending}
                deleteRound={deleteRound}
                onModeChange={onModeChange}
                onClose={onClose}
                onConfirmDelete={onConfirmDelete}
              />
            ) : null}
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function MessageDeleteSection({
  message,
  confirming,
  disabled,
  pending,
  deleteRound,
  onModeChange,
  onClose,
  onConfirmDelete,
}: {
  message: ChatMessage;
  confirming: boolean;
  disabled: boolean;
  pending: boolean;
  deleteRound: ((message: ChatMessage) => void) | null;
  onModeChange: (mode: 'menu' | 'delete') => void;
  onClose: () => void;
  onConfirmDelete: (message: ChatMessage) => void;
}) {
  return (
    <div className="mt-1 border-t border-border dark:border-white/5 pt-1">
      {confirming ? (
        <>
          <div
            className="flex min-h-12 items-center gap-1 rounded-xl bg-destructive/10 pl-3 pr-1"
            data-testid="message-delete-confirm"
          >
            <Trash2 className="mr-1 size-4 shrink-0 text-destructive" aria-hidden />
            <span className="mr-auto text-sm" role="status">
              确认吗？
            </span>
            <Button
              variant="ghost"
              className="min-h-11 px-2 text-xs text-muted-foreground"
              disabled={pending}
              onClick={() => onModeChange('menu')}
            >
              取消
            </Button>
            <Button
              variant="ghost"
              className="min-h-11 min-w-11 px-2 text-xs font-medium text-destructive hover:bg-destructive/10 hover:text-destructive"
              aria-label="确认删除"
              disabled={disabled || pending}
              onClick={() => onConfirmDelete(message)}
            >
              {pending ? <Loader2 className="size-4 animate-spin" aria-label="删除中" /> : '确认'}
            </Button>
          </div>
          <p className="px-3 pt-2 text-[11px] leading-relaxed text-muted-foreground">
            只删除这一条，后面的聊天会保留。
          </p>
        </>
      ) : (
        <Button
          variant="ghost"
          className="min-h-12 w-full justify-start gap-3 rounded-xl text-destructive"
          onClick={() => {
            if (!deleteRound) {
              onModeChange('delete');
              return;
            }
            onClose();
            deleteRound(message);
          }}
        >
          <Trash2 className="size-4" aria-hidden />
          {deleteRound ? '删除这一轮' : '删除这条'}
        </Button>
      )}
    </div>
  );
}
