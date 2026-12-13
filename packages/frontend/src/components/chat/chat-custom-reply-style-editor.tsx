'use client';
import { useState } from 'react';
import {
  CUSTOM_REPLY_STYLE_INSTRUCTIONS_MAX,
  CUSTOM_REPLY_STYLE_NAME_MAX,
  type CustomReplyStyle,
} from '@miniapp/shared';
import { cn } from '@/lib/utils';
import type { CustomStyleDraft } from './use-custom-reply-styles';

const PLACEHOLDER =
  '比如：嘴上推开你，身体却越贴越近。被你碰到会先躲，躲着躲着又自己靠回来，声音越来越软';

interface ChatCustomReplyStyleEditorProps {
  /** null = 加新标签 */
  style: CustomReplyStyle | null;
  pending: boolean;
  deletePending: boolean;
  error: string | null;
  onSave: (draft: CustomStyleDraft) => void;
  onCancel: () => void;
  onDelete: () => void;
}

/**
 * 加 / 改自己的回复风格。具体要求在上、必填：它原文喂给模型；标签名在下、可不填，只是显示用。
 * 父组件用 key 区分新旧标签，切换时草稿重来。
 */
export function ChatCustomReplyStyleEditor({
  style,
  pending,
  deletePending,
  error,
  onSave,
  onCancel,
  onDelete,
}: ChatCustomReplyStyleEditorProps) {
  const [instructions, setInstructions] = useState(style?.instructions ?? '');
  const [name, setName] = useState(style?.name ?? '');
  const length = Array.from(instructions).length;
  const empty = instructions.trim() === '';

  return (
    <div className="mt-2.5 flex flex-col gap-2 rounded-xl border border-reply-style/30 bg-reply-style/[0.06] p-2.5">
      <div className="flex items-baseline justify-between px-0.5 text-xs font-medium text-reply-style">
        <span>写得越详细，效果越好</span>
        <span className="text-[10.5px] font-normal tabular-nums text-muted-foreground">
          {length}/{CUSTOM_REPLY_STYLE_INSTRUCTIONS_MAX}
        </span>
      </div>
      <textarea
        value={instructions}
        onChange={(event) => setInstructions(event.target.value)}
        maxLength={CUSTOM_REPLY_STYLE_INSTRUCTIONS_MAX}
        rows={4}
        // 新加时直接进入输入；改已有的不抢焦点，免得一点笔就弹键盘挡住标签
        autoFocus={style === null}
        disabled={pending}
        aria-label="具体要求"
        placeholder={PLACEHOLDER}
        className="block w-full resize-none rounded-xl border border-transparent bg-foreground/[0.065] px-3 py-[9px] text-[13px] leading-5 text-foreground placeholder:text-muted-foreground focus-visible:border-reply-style/55 focus-visible:outline-none disabled:opacity-60"
      />
      <input
        type="text"
        value={name}
        onChange={(event) => setName(event.target.value)}
        maxLength={CUSTOM_REPLY_STYLE_NAME_MAX}
        disabled={pending}
        aria-label="标签名"
        placeholder="标签名，可不填"
        enterKeyHint="done"
        autoComplete="off"
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            event.currentTarget.blur();
          }
        }}
        className="h-8 w-full min-w-0 rounded-[10px] border border-transparent bg-foreground/[0.065] px-3 text-[12.5px] text-foreground placeholder:text-muted-foreground focus-visible:border-reply-style/55 focus-visible:outline-none disabled:opacity-60"
      />
      {error ? (
        <p className="px-0.5 text-[11px] text-destructive" role="alert">
          {error}
        </p>
      ) : null}
      <div className="flex items-center gap-1.5">
        {style ? (
          <button
            type="button"
            disabled={pending}
            onClick={onDelete}
            className="h-[30px] px-1 text-[12.5px] font-medium text-muted-foreground underline underline-offset-[3px] disabled:opacity-50"
          >
            {deletePending ? '删除中…' : '删除'}
          </button>
        ) : null}
        <span className="flex-1" />
        <button
          type="button"
          disabled={pending}
          onClick={onCancel}
          className="h-[30px] rounded-full px-3.5 text-[12.5px] font-medium text-muted-foreground disabled:opacity-50"
        >
          取消
        </button>
        <button
          type="button"
          disabled={empty || pending}
          onClick={() => onSave({ instructions, name })}
          className={cn(
            'h-[30px] rounded-full bg-reply-style px-3.5 text-[12.5px] font-medium text-card disabled:opacity-35',
            pending && !deletePending && 'cursor-wait'
          )}
        >
          {pending && !deletePending ? '保存中…' : '保存'}
        </button>
      </div>
    </div>
  );
}
