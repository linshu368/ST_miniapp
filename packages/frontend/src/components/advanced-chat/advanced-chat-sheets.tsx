'use client';

import { useState, type ReactNode } from 'react';
import type { AdvancedShortcut } from '@miniapp/shared';
import { ChatModelSwitcher } from '@/components/chat/chat-model-switcher';
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet';
import { useSaveAdvancedChatSettings } from '@/lib/api/advanced-chat';
import { useTelegramBackButton } from '@/lib/telegram';
import { usePullDownToClose } from '@/components/chat/use-pull-down-close';
import { SavedSlider } from './saved-slider';

const MAX_ROUNDS = 50;

export function BottomSheet({
  open,
  title,
  description,
  onClose,
  seeThrough,
  children,
}: {
  open: boolean;
  title: string;
  description: string;
  onClose: () => void;
  /** 调外观时要看得清后面的对话 */
  seeThrough?: boolean;
  children: ReactNode;
}) {
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null);
  usePullDownToClose(scroller, onClose);
  useTelegramBackButton(open ? onClose : null, 'dialog');
  return (
    <Sheet open={open} onOpenChange={(next) => !next && onClose()}>
      <SheetContent
        ref={setScroller}
        side="bottom"
        overlayClassName={seeThrough ? 'bg-transparent backdrop-blur-none' : undefined}
        className="chat-scroll-area max-h-[82vh] overflow-y-auto rounded-t-3xl border-border bg-background px-4 pb-[calc(env(safe-area-inset-bottom)+1.5rem)] pt-5"
        onInteractOutside={(event) => {
          // VIP 说明是单独弹出来的，在里面操作不应该关掉引擎面板
          if (event.target instanceof Element && event.target.closest('[data-model-vip-dialog]'))
            event.preventDefault();
        }}
      >
        <SheetTitle className="text-[16px] font-bold">{title}</SheetTitle>
        <SheetDescription className="sr-only">{description}</SheetDescription>
        <div className="mt-4">{children}</div>
      </SheetContent>
    </Sheet>
  );
}

export function AdvancedEngineSheet({
  open,
  onClose,
  characterId,
  returnTo,
  generating,
}: {
  open: boolean;
  onClose: () => void;
  characterId: string;
  returnTo: string;
  generating: boolean;
}) {
  return (
    <BottomSheet
      open={open}
      title="引擎选择"
      description="选择驱动对话的引擎与模型"
      onClose={onClose}
    >
      <ChatModelSwitcher
        characterId={characterId}
        returnTo={returnTo}
        generating={generating}
        onSwitched={onClose}
      />
    </BottomSheet>
  );
}

export function AdvancedShortcutSheet({
  open,
  onClose,
  shortcuts,
  onPick,
}: {
  open: boolean;
  onClose: () => void;
  shortcuts: AdvancedShortcut[];
  onPick: (command: string) => void;
}) {
  return (
    <BottomSheet open={open} title="快捷指令" description="选一条填进输入框" onClose={onClose}>
      {shortcuts.map(({ label, command }, index) => (
        <button
          key={index}
          type="button"
          onClick={() => onPick(command)}
          className="block min-h-[52px] w-full truncate border-b border-border/60 text-left text-[15px] last:border-b-0"
        >
          {label || command}
        </button>
      ))}
    </BottomSheet>
  );
}

export function AdvancedMemorySheet({
  open,
  onClose,
  sessionId,
  rounds,
}: {
  open: boolean;
  onClose: () => void;
  sessionId: string | null;
  rounds: number;
}) {
  const { mutate, isError } = useSaveAdvancedChatSettings(sessionId);
  return (
    <BottomSheet
      open={open}
      title="记忆"
      description="设置每次回复带上最近几轮对话"
      onClose={onClose}
    >
      <div className="rounded-2xl border border-border bg-card p-4">
        <SavedSlider
          label="基础记忆轮数"
          min={0}
          max={MAX_ROUNDS}
          step={1}
          saved={rounds}
          display={(value) => `${value} 轮`}
          onSave={(history_rounds) => mutate({ history_rounds })}
        />
        <div className="flex justify-between text-[12px] text-muted-foreground" aria-hidden>
          <span>0</span>
          <span>{MAX_ROUNDS}</span>
        </div>
        <SaveFailed show={isError} />
      </div>
    </BottomSheet>
  );
}

export function SaveFailed({ show }: { show: boolean }) {
  return show ? (
    <p role="alert" className="mt-2 text-[12px] text-destructive">
      没保存上，请重试
    </p>
  ) : null;
}
