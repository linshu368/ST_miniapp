'use client';

import { createContext, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Check, Loader2, MoreHorizontal, Pencil } from 'lucide-react';
import { splitEditableReply, type ChatMessage } from '@miniapp/shared';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';

/**
 * 角色卡试聊提供：菜单里的删除改成「删除这一轮」（我的话和 TA 的回复一起），
 * 不再二次确认，删完由试聊页给撤销。
 */
export const ChatRoundDeleteContext = createContext<((message: ChatMessage) => void) | null>(null);

/** 轻量触发按钮：零状态、零弹窗、零 splitEditableReply，供每条历史消息复用。 */
export function ChatMessageMenuButton({
  message,
  disabled,
  branchPending,
  onClick,
}: {
  message: ChatMessage;
  disabled: boolean;
  branchPending?: boolean;
  onClick: () => void;
}) {
  const who = message.role === 'user' ? '我的消息' : '角色回复';
  return (
    <button
      type="button"
      aria-label={`第${message.turn_index}轮${who}操作`}
      disabled={disabled}
      onClick={onClick}
      className="inline-flex size-11 shrink-0 items-center justify-center rounded-full text-muted-foreground/70 transition-colors hover:bg-border/70 dark:hover:bg-white/5 hover:text-foreground active:bg-border/70 dark:active:bg-white/10 disabled:opacity-30"
    >
      {branchPending ? (
        <Loader2 className="size-4 animate-spin" aria-hidden />
      ) : (
        <MoreHorizontal className="size-[18px]" aria-hidden />
      )}
    </button>
  );
}

/** 轻量正文编辑触发按钮：仅在可编辑的角色回复下方展示。 */
export function ChatMessageEditButton({
  message,
  disabled,
  onClick,
}: {
  message: ChatMessage;
  disabled: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={`编辑第${message.turn_index}轮${message.role === 'assistant' ? '角色正文' : '我的消息'}`}
      title={message.role === 'assistant' ? '编辑正文' : '编辑消息'}
      disabled={disabled}
      onClick={onClick}
      className="inline-flex size-11 shrink-0 items-center justify-center rounded-full text-muted-foreground/70 transition-colors hover:bg-border/70 dark:hover:bg-white/5 hover:text-foreground active:bg-border/70 dark:active:bg-white/10 disabled:opacity-30"
    >
      <Pencil className="size-4" aria-hidden />
    </button>
  );
}

function useInlineEditorLayout(
  input: React.RefObject<HTMLTextAreaElement>,
  draft: string,
  viewportHeight: number | null | undefined,
  error: string
) {
  useLayoutEffect(() => {
    const node = input.current;
    if (!node) return;
    // Keep the active sentence in view; do not send the reader back to the chat tail.
    node.focus({ preventScroll: true });
    node.setSelectionRange(node.value.length, node.value.length);
  }, [input]);

  useLayoutEffect(() => {
    const node = input.current;
    if (!node) return;
    node.style.height = 'auto';
    node.style.height = `${Math.min(Math.max(120, node.scrollHeight), Math.max(80, (viewportHeight ?? 600) - 260))}px`;
  }, [input, draft, viewportHeight]);

  useLayoutEffect(() => {
    input.current
      ?.closest('[data-testid=message-inline-editor]')
      ?.scrollIntoView({ block: 'nearest' });
  }, [input, viewportHeight, error]);
}

/**
 * 原地行内编辑器：仅在当前被编辑的那一条消息上按需挂载，
 * 打开时才执行一次 splitEditableReply，且只有本组件消费 viewportHeight。
 */
export function ChatMessageInlineEditor({
  message,
  enabled,
  disabled,
  viewportHeight,
  pending,
  error,
  wholeReply = false,
  onValidationError,
  onSave,
  onRegenerate,
  onCancel,
}: {
  message: ChatMessage;
  enabled: boolean;
  disabled: boolean;
  viewportHeight?: number | null;
  pending: boolean;
  error: string;
  /** 高级卡：回复里没有我们的状态区，整条原文都能改 */
  wholeReply?: boolean;
  onValidationError: (message: string) => void;
  onSave: (content: string, expectedVersion: number) => void;
  /** 高级卡最后一轮：改完我的话，直接让对方重新回 */
  onRegenerate?: (content: string, expectedVersion: number) => void;
  onCancel: () => void;
}) {
  const editableBody = useMemo(
    () =>
      message.role === 'assistant' && !wholeReply
        ? splitEditableReply(message.content).body
        : message.content,
    [message.content, message.role, wholeReply]
  );
  const [draft, setDraft] = useState(editableBody);
  const [baseVersion] = useState(message.edit_version ?? 0);
  const input = useRef<HTMLTextAreaElement>(null);
  const who = message.role === 'user' ? '我的消息' : '角色回复';
  const maximum = message.role === 'user' ? 8000 : 65_536;
  useInlineEditorLayout(input, draft, viewportHeight, error);

  const blocked = disabled || !enabled || pending || !draft.trim() || draft.length > maximum;
  const handleSave = () => {
    if (pending || disabled || !enabled) return;
    if (message.role === 'assistant' && !wholeReply && splitEditableReply(draft).protectedTail) {
      onValidationError('这里只需填写正文，下面的选项、状态和记忆会自动保留。');
      return;
    }
    onSave(draft, baseVersion);
  };

  return (
    <div
      className="my-2 w-full min-w-0 rounded-2xl border border-primary/25 bg-card/70 p-3 shadow-sm"
      data-testid="message-inline-editor"
    >
      <div className="mb-2 flex items-center gap-1.5 text-xs text-muted-foreground">
        <Pencil className="size-3" aria-hidden />
        编辑{who}
      </div>
      <Textarea
        ref={input}
        aria-label={`编辑${who}`}
        value={draft}
        maxLength={maximum}
        readOnly={pending}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Escape' && !pending) onCancel();
        }}
        className="min-h-[80px] resize-none border-0 bg-transparent px-1 text-[length:calc(16px*var(--reply-scale,1))] leading-relaxed shadow-none focus-visible:ring-0"
        style={{ height: Math.max(80, Math.min(260, (viewportHeight ?? 600) - 260)) }}
      />
      {error ? (
        <p role="alert" className="my-2 text-xs text-destructive">
          {error}
        </p>
      ) : null}
      <InlineEditorFooter
        hint={message.role === 'assistant' && !wholeReply ? '仅编辑正文' : '只修改这一条'}
        pending={pending}
        blocked={blocked}
        changed={draft !== editableBody}
        onCancel={onCancel}
        onSave={handleSave}
        onRegenerate={onRegenerate && (() => onRegenerate(draft, baseVersion))}
      />
    </div>
  );
}

function InlineEditorFooter({
  hint,
  pending,
  blocked,
  changed,
  onCancel,
  onSave,
  onRegenerate,
}: {
  hint: string;
  pending: boolean;
  blocked: boolean;
  changed: boolean;
  onCancel: () => void;
  onSave: () => void;
  onRegenerate?: () => void;
}) {
  return (
    <div className="mt-2 flex items-center justify-between gap-2 border-t border-border dark:border-white/5 pt-2">
      <span className="text-[11px] text-muted-foreground">{onRegenerate ? null : hint}</span>
      <div className="flex gap-1">
        <Button
          type="button"
          variant="ghost"
          className="min-h-11 px-3"
          disabled={pending}
          onClick={onCancel}
        >
          取消
        </Button>
        <Button
          type="button"
          variant={onRegenerate ? 'secondary' : 'default'}
          className="min-h-11 gap-1 rounded-xl px-4"
          disabled={blocked || !changed}
          onClick={onSave}
        >
          {pending ? (
            <Loader2 className="size-3.5 animate-spin" aria-hidden />
          ) : (
            <Check className="size-3.5" aria-hidden />
          )}
          {pending ? '保存中' : '保存'}
        </Button>
        {onRegenerate ? (
          <Button
            type="button"
            className="min-h-11 rounded-xl px-4"
            disabled={blocked}
            onClick={onRegenerate}
          >
            重新生成
          </Button>
        ) : null}
      </div>
    </div>
  );
}
