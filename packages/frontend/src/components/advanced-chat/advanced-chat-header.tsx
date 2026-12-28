'use client';

import { ChevronDown, History, Plus } from 'lucide-react';
import type { ReactNode } from 'react';
import { requireAccount } from '@/lib/auth/login-sheet';
import { useSelectedEngine } from '@/hooks/use-selected-engine';
import type { ChatPageModel } from '@/hooks/use-chat-page';

/** 顶栏在作者 CSS 的范围里；最左边空出的位置留给范围外的返回键。 */
export function AdvancedChatHeader({
  model: m,
  title,
  leftSlot,
  onOpenEngine,
  onNewConversation,
}: {
  model: ChatPageModel;
  title: string;
  leftSlot?: ReactNode;
  onOpenEngine: () => void;
  onNewConversation: () => void;
}) {
  const engine = useSelectedEngine({
    characterId: m.entry.characterId,
    guestChat: m.guestChat,
    enabled: m.entry.enrichReady,
  });
  return (
    <header className="bd-topbar grid shrink-0 grid-cols-[92px_minmax(0,1fr)_92px] items-center border-b border-border/60 px-1 pb-1.5 pt-[calc(env(safe-area-inset-top)+0.375rem)]">
      <div className="flex min-h-11 items-center pl-11">{leftSlot}</div>
      <div className="flex min-w-0 flex-col items-center">
        <span className="max-w-full truncate text-[15px] font-semibold">{title}</span>
        <button
          type="button"
          aria-label={`当前${engine.label}，展开引擎选择`}
          onClick={() => {
            if (m.guestChat && !requireAccount('feature')) return;
            onOpenEngine();
          }}
          className="bd-model-selector mt-0.5 inline-flex min-h-7 max-w-full items-center gap-1 rounded-full border border-border bg-card px-2.5 text-[11.5px]"
        >
          <span className="size-1.5 shrink-0 rounded-full bg-emerald-500" aria-hidden />
          <span className="truncate">{engine.label}</span>
          <ChevronDown className="size-3 shrink-0" aria-hidden />
        </button>
      </div>
      <div className="flex justify-end">
        <IconButton
          label="新对话"
          disabled={m.entry.session.createConversation.isPending}
          onClick={onNewConversation}
        >
          <Plus className="size-5" aria-hidden />
        </IconButton>
        <IconButton
          label="对话记录"
          onClick={() => {
            m.entry.setSessionsLoaded(true);
            m.entry.setSessionsOpen(true);
          }}
        >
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
