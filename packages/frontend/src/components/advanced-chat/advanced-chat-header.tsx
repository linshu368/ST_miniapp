'use client';

import { ChevronDown, History, Plus } from 'lucide-react';
import type { ReactNode } from 'react';

/** 作者点名 `.bd-topbar` 才改得到；最左边空出的位置留给范围外的返回键。 */
export function AdvancedChatHeader({
  title,
  engineLabel,
  leftSlot,
  creating = false,
  onOpenEngine,
  onNewConversation,
  onOpenHistory,
}: {
  title: string;
  engineLabel: string;
  leftSlot?: ReactNode;
  /** 正在建新对话 */
  creating?: boolean;
  onOpenEngine: () => void;
  onNewConversation: () => void;
  onOpenHistory: () => void;
}) {
  return (
    <header className="bd-topbar grid shrink-0 grid-cols-[92px_minmax(0,1fr)_92px] items-center border-b border-border/60 px-1 pb-1.5 pt-[calc(env(safe-area-inset-top)+0.375rem)]">
      <div className="flex min-h-11 items-center pl-11">{leftSlot}</div>
      <div className="flex min-w-0 flex-col items-center">
        <span className="max-w-full truncate text-[15px] font-semibold">{title}</span>
        <button
          type="button"
          aria-label={`当前${engineLabel}，展开引擎选择`}
          onClick={onOpenEngine}
          className="bd-model-selector mt-0.5 inline-flex min-h-7 max-w-full items-center gap-1 rounded-full border border-border bg-card px-2.5 text-[11.5px] text-foreground"
        >
          <span className="size-1.5 shrink-0 rounded-full bg-emerald-500" aria-hidden />
          <span className="truncate">{engineLabel}</span>
          <ChevronDown className="size-3 shrink-0" aria-hidden />
        </button>
      </div>
      <div className="flex justify-end">
        <IconButton label="新对话" disabled={creating} onClick={onNewConversation}>
          <Plus className="size-5" aria-hidden />
        </IconButton>
        <IconButton label="对话记录" onClick={onOpenHistory}>
          <History className="size-[19px]" aria-hidden />
        </IconButton>
      </div>
    </header>
  );
}

function IconButton({
  label,
  disabled,
  onClick,
  children,
}: {
  label: string;
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className="flex size-11 items-center justify-center rounded-full active:scale-95 disabled:opacity-40"
    >
      {children}
    </button>
  );
}
