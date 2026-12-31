'use client';

import { useState, type ReactNode } from 'react';
import { Check } from 'lucide-react';
import { usePullDownToClose } from '@/components/chat/use-pull-down-close';
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet';
import { useTelegramBackButton } from '@/lib/telegram';

export function EditorSheet({
  title,
  onClose,
  focusFirst = true,
  children,
}: {
  title: string;
  onClose: () => void;
  /** 第一个能点的是搜索框时关掉，手机上会一打开就弹键盘 */
  focusFirst?: boolean;
  children: ReactNode;
}) {
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null);
  usePullDownToClose(scroller, onClose);
  useTelegramBackButton(onClose, 'dialog');
  return (
    <Sheet open onOpenChange={(open) => !open && onClose()}>
      <SheetContent
        ref={setScroller}
        side="bottom"
        onOpenAutoFocus={focusFirst ? undefined : (event) => event.preventDefault()}
        className="chat-scroll-area max-h-[82vh] overflow-y-auto rounded-t-3xl border-border bg-background px-4 pb-[calc(env(safe-area-inset-bottom)+1.25rem)] pt-5"
      >
        <SheetTitle className="mb-3 text-[16px] font-bold">{title}</SheetTitle>
        <SheetDescription className="sr-only">{title}</SheetDescription>
        {children}
      </SheetContent>
    </Sheet>
  );
}

export function SheetRow({
  onClick,
  children,
  note,
  selected,
  disabled,
}: {
  onClick: () => void;
  children: ReactNode;
  note?: ReactNode;
  selected?: boolean;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      aria-pressed={selected}
      onClick={onClick}
      className="flex min-h-[52px] w-full items-center gap-3 border-b border-border/60 text-left text-[15px] last:border-b-0 disabled:opacity-45"
    >
      <span className="min-w-0 flex-1 truncate">{children}</span>
      {note ? <span className="shrink-0 text-xs text-muted-foreground">{note}</span> : null}
      {selected ? <Check className="size-4 shrink-0 text-primary" aria-hidden /> : null}
    </button>
  );
}
