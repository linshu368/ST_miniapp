'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { AdvancedShortcut } from '@miniapp/shared';
import { ChatModelSwitcher } from '@/components/chat/chat-model-switcher';
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet';
import { useSaveHistoryRoundsMutation } from '@/lib/api/advanced-chat';
import { useTelegramBackButton } from '@/lib/telegram';
import { usePullDownToClose } from '@/components/chat/use-pull-down-close';

const MAX_ROUNDS = 50;
/** 拖动停下这么久才存一次 */
const SAVE_DELAY_MS = 400;

function BottomSheet({
  open,
  title,
  description,
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  description: string;
  onClose: () => void;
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
  return (
    <BottomSheet
      open={open}
      title="记忆"
      description="设置每次回复带上最近几轮对话"
      onClose={onClose}
    >
      <HistoryRounds sessionId={sessionId} rounds={rounds} />
    </BottomSheet>
  );
}

function HistoryRounds({ sessionId, rounds }: { sessionId: string | null; rounds: number }) {
  const { mutate, isError } = useSaveHistoryRoundsMutation(sessionId);
  const [value, setValue] = useState(rounds);
  const pending = useRef<number | null>(null);
  const save = useRef(mutate);
  save.current = mutate;
  // 存失败会退回原值，滑杆跟着回去
  useEffect(() => setValue(rounds), [rounds]);
  useEffect(() => {
    if (value === rounds) return;
    pending.current = value;
    const timer = window.setTimeout(() => {
      pending.current = null;
      save.current(value);
    }, SAVE_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [value, rounds]);
  // 刚拖完就关面板也要存上
  useEffect(
    () => () => {
      if (pending.current !== null) save.current(pending.current);
    },
    []
  );
  return (
    <div className="rounded-2xl border border-border bg-card p-4">
      <div className="flex items-center justify-between text-[14px]">
        <span className="font-semibold">基础记忆轮数</span>
        <span className="font-semibold tabular-nums">{value} 轮</span>
      </div>
      <input
        type="range"
        min={0}
        max={MAX_ROUNDS}
        step={1}
        value={value}
        aria-label="基础记忆轮数"
        aria-valuetext={`${value} 轮`}
        onChange={(event) => setValue(Number(event.currentTarget.value))}
        className="mt-3 h-10 w-full accent-primary"
      />
      <div className="flex justify-between text-[12px] text-muted-foreground" aria-hidden>
        <span>0</span>
        <span>{MAX_ROUNDS}</span>
      </div>
      {isError ? (
        <p role="alert" className="mt-2 text-[12px] text-destructive">
          没保存上，请重试
        </p>
      ) : null}
    </div>
  );
}
