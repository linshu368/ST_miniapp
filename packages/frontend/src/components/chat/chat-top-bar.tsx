'use client';

import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ChevronDown, ChevronLeft, CircleHelp, PanelLeft, Scan } from 'lucide-react';
import * as DialogPrimitive from '@radix-ui/react-dialog';

import { growthPromptKeys } from '@/lib/api/growth-prompts';
import { modelCatalogKeys, useModelCatalogQuery } from '@/lib/api/models';
import { freeZoneBoundaryDelay, isFreeZoneOpen, selectedFreeZoneModel } from '@/lib/free-zone';
import { requireAccount } from '@/lib/auth/login-sheet';
import { useHasGuestChat } from '@/lib/auth/session';
import { useChatEnrichReady } from './chat-entry-readiness';
import { cn } from '@/lib/utils';
import { useChatPureModeStore } from '@/stores/chat-pure-mode-store';
import { usePlayerAssistantStore } from '@/stores/player-assistant-store';

import { ChatModelSwitcher } from './chat-model-switcher';

const engineLabels: Record<string, string> = {
  light: '轻量引擎',
  standard: '标准引擎',
  premium: '旗舰引擎',
};

interface ChatTopBarProps {
  onBack: () => void;
  backLabel?: '返回发现' | '返回对话' | '返回收藏' | '返回我的创作' | '返回作者空间';
  characterId: string;
  title: string;
  characterName?: string;
  onOpenCharacter: () => void;
  onOpenSessions: () => void;
  returnTo: string;
  generating: boolean;
  /** 续章分享图标，放在玩法助手左边 */
  shareSlot?: React.ReactNode;
}

/**
 * 顶栏在角色名下方居中放当前模型胶囊。
 * 仍然用 sticky：键盘弹起时整页跟着 visualViewport 缩，fixed 会脱离那个容器。
 */
export function ChatTopBar({
  onBack,
  backLabel = '返回发现',
  characterId,
  title,
  characterName,
  onOpenCharacter,
  onOpenSessions,
  returnTo,
  generating,
  shareSlot,
}: ChatTopBarProps) {
  const [modelOpen, setModelOpen] = useState(false);
  // Web 游客固定用免费模型：不读目录，点引擎弹注册。
  const guestChat = useHasGuestChat();
  const openModel = (next: boolean) => {
    if (next && guestChat && !requireAccount('feature')) return;
    setModelOpen(next);
  };
  const pure = useChatPureModeStore((state) => state.enabled);
  const summoned = useChatPureModeStore((state) => state.summoned);
  const hidden = pure && !summoned;
  // 纯净模式收起顶栏时，挂在顶栏里的引擎面板一起关掉，免得下次叫出时还开着。
  useEffect(() => {
    if (hidden) setModelOpen(false);
  }, [hidden]);
  // 与聊天页同波：P0 会话优先；有 last-good 占位时可先展示标签。
  const enrichReady = useChatEnrichReady();
  const catalog = useModelCatalogQuery({
    enabled: !guestChat && (enrichReady || modelOpen),
    characterId,
  });
  const selectedId = catalog.data?.selected_model_id ?? catalog.data?.catalog.default_model_id;
  const selectedTier = catalog.data?.catalog.tiers.find((tier) =>
    tier.models.some((model) => model.id === selectedId)
  );
  const freeSelected = selectedFreeZoneModel(catalog.data);
  const freeZone = catalog.data?.free_zone ?? null;
  // 栏目开放、但用户还没在用免费模型时，胶囊挂一个小角标把人引进面板。
  const showFreeBadge = isFreeZoneOpen(freeZone) && !freeSelected;
  const modelLabel =
    guestChat || freeSelected
      ? '畅聊引擎'
      : selectedTier
        ? (engineLabels[selectedTier.key] ?? '选择引擎')
        : '选择引擎';

  // 到了栏目开始/结束的时间点重新拉一次目录，面板关着时角标和选择也会跟着更新。
  const queryClient = useQueryClient();
  const boundaryDelay = freeZoneBoundaryDelay(freeZone);
  useEffect(() => {
    if (boundaryDelay === null) return;
    const timer = setTimeout(() => {
      void queryClient.invalidateQueries({ queryKey: modelCatalogKeys.detail });
      // 试用到点、畅聊日开始/结束时 VIP 弹窗的资格也跟着变，不必等下次打开小程序。
      void queryClient.invalidateQueries({ queryKey: growthPromptKeys.all });
    }, boundaryDelay + 1000);
    return () => clearTimeout(timer);
  }, [boundaryDelay, queryClient]);

  return (
    <DialogPrimitive.Root open={modelOpen} onOpenChange={openModel} modal={false}>
      <header className={headerClass(pure, hidden)}>
        <div className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-1">
          <div className="flex items-center">
            <button
              type="button"
              onClick={onBack}
              aria-label={backLabel}
              data-reply-tour="back"
              className="flex min-h-10 shrink-0 items-center gap-0.5 rounded-full px-1.5 text-[11px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground active:scale-95"
            >
              <ChevronLeft className="size-4" strokeWidth={2.2} aria-hidden />
              <span>{backLabel.replace('返回', '')}</span>
            </button>
            <IconButton label="对话记录" onClick={onOpenSessions} muted>
              <PanelLeft className="size-[19px]" strokeWidth={2} aria-hidden />
            </IconButton>
          </div>

          <div className="flex min-w-0 flex-col items-center">
            <button
              type="button"
              onClick={onOpenCharacter}
              aria-label={`查看 ${characterName ?? title} 的详情`}
              className="flex min-h-8 max-w-full items-center justify-center gap-1 rounded-lg px-1 text-center text-[15px] font-semibold tracking-tight text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              <span className="truncate">{title}</span>
              <ChevronDown className="size-3 shrink-0 text-muted-foreground/60" aria-hidden />
            </button>
            <ModelTrigger
              modelLabel={modelLabel}
              modelOpen={modelOpen}
              freeSelected={guestChat || Boolean(freeSelected)}
              showFreeBadge={showFreeBadge}
            />
          </div>

          {/* 收藏在大厅、详情等处都能做，对话页顶栏不再放；剩下两个按钮贴近右缘，点击区仍是整颗按钮 */}
          <div className="-mr-1.5 flex shrink-0 items-center">
            {shareSlot}
            <PlayerAssistantHeaderButton guestChat={guestChat} />
            <PureModeToggle />
          </div>
        </div>

        <ModelPanel
          characterId={characterId}
          returnTo={returnTo}
          generating={generating}
          onSwitched={() => setModelOpen(false)}
        />
      </header>
    </DialogPrimitive.Root>
  );
}

function headerClass(pure: boolean, hidden: boolean): string {
  return cn(
    'z-20 border-b border-border/60 bg-background/95 px-2 py-2 pt-[calc(env(safe-area-inset-top)+0.5rem)] shadow-[0_1px_12px_rgba(15,23,42,0.04)] backdrop-blur-xl group-data-[bg=on]/chat:bg-background/75 group-data-[bg=on]/chat:backdrop-blur-none',
    // 纯净模式：顶栏浮在正文上方，叫出时滑下来，不把正文往下挤。
    pure
      ? cn(
          'absolute inset-x-0 top-0 transition-[transform,opacity,visibility] duration-200 motion-reduce:transition-none',
          hidden ? 'invisible -translate-y-full opacity-0' : 'visible translate-y-0 opacity-100'
        )
      : 'sticky top-0'
  );
}

/** 聊天顶栏侧边的轻量 AI玩法助手入口：纯净模式随顶栏一并隐藏，不打扰正文阅读。 */
function PlayerAssistantHeaderButton({ guestChat }: { guestChat: boolean }) {
  return (
    <button
      type="button"
      onClick={() => {
        if (guestChat && !requireAccount('feature')) return;
        usePlayerAssistantStore.getState().openDrawer();
      }}
      aria-label="AI玩法助手"
      className="flex h-11 w-9 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground active:scale-95"
    >
      <CircleHelp className="size-[18px]" strokeWidth={2} aria-hidden />
    </button>
  );
}

/** 纯净模式开关：进和出都是这一个按钮，放在顶栏最右。 */
function PureModeToggle() {
  const pure = useChatPureModeStore((state) => state.enabled);
  const setPure = useChatPureModeStore((state) => state.setEnabled);
  return (
    <IconButton
      label={pure ? '退出纯净模式' : '纯净模式'}
      onClick={() => setPure(!pure)}
      pressed={pure}
      muted
    >
      <Scan className="size-[19px]" strokeWidth={2} aria-hidden />
    </IconButton>
  );
}

function ModelPanel({
  characterId,
  returnTo,
  generating,
  onSwitched,
}: {
  characterId: string;
  returnTo: string;
  generating: boolean;
  onSwitched: () => void;
}) {
  // 非模态 Radix 面板保留 Esc、焦点恢复与外部点击关闭，位置随 sticky 顶栏移动。
  return (
    <DialogPrimitive.Content
      className="chat-scroll-area absolute inset-x-2 top-full mt-2 max-h-[min(70dvh,36rem)] overflow-y-auto overscroll-contain rounded-3xl border border-primary/25 bg-background p-4 pb-[calc(env(safe-area-inset-bottom)+1rem)] shadow-2xl outline-none data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:slide-in-from-top-2 duration-150 motion-reduce:animate-none motion-reduce:transition-none sm:inset-x-0 sm:mx-auto sm:max-w-md"
      onInteractOutside={(event) => {
        // VIP 说明使用 Portal；在其内部交互不应卸载承载该弹窗的引擎面板。
        if (event.target instanceof Element && event.target.closest('[data-model-vip-dialog]')) {
          event.preventDefault();
        }
      }}
    >
      <DialogPrimitive.Title className="text-[16px] font-bold text-foreground">
        引擎选择
      </DialogPrimitive.Title>
      <DialogPrimitive.Description className="sr-only">
        选择驱动对话的引擎与模型
      </DialogPrimitive.Description>
      <div className="mt-4">
        <ChatModelSwitcher
          characterId={characterId}
          returnTo={returnTo}
          generating={generating}
          onSwitched={onSwitched}
        />
      </div>
    </DialogPrimitive.Content>
  );
}

function IconButton({
  label,
  onClick,
  muted,
  pressed,
  children,
}: {
  label: string;
  onClick: () => void;
  muted?: boolean;
  /** 开关类按钮：打开时用主色底标出当前状态 */
  pressed?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      aria-pressed={pressed}
      className={cn(
        'flex size-11 shrink-0 items-center justify-center rounded-full transition-colors hover:bg-muted active:scale-95',
        pressed
          ? 'bg-primary/15 text-primary hover:bg-primary/20'
          : muted
            ? 'text-muted-foreground hover:text-foreground'
            : 'text-foreground'
      )}
    >
      {children}
    </button>
  );
}

function ModelTrigger({
  modelLabel,
  modelOpen,
  freeSelected,
  showFreeBadge,
}: {
  modelLabel: string;
  modelOpen: boolean;
  freeSelected: boolean;
  showFreeBadge: boolean;
}) {
  return (
    <DialogPrimitive.Trigger asChild>
      <button
        type="button"
        aria-label={`当前${modelLabel}，${modelOpen ? '收起' : '展开'}引擎选择`}
        className={cn(
          'relative mt-1 inline-flex min-h-8 max-w-full items-center gap-1 rounded-full border px-3 text-[11px] font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary',
          freeSelected
            ? 'border-free-zone/80 bg-free-zone/15 text-free-zone'
            : 'border-primary/70 bg-primary/10 text-primary'
        )}
      >
        <span
          className={cn(
            'size-1.5 shrink-0 rounded-full',
            freeSelected
              ? 'bg-free-zone shadow-[0_0_6px_hsl(var(--free-zone)/0.9)]'
              : 'bg-emerald-600 dark:bg-emerald-400 dark:shadow-[0_0_6px_rgba(52,211,153,0.8)]'
          )}
          aria-hidden
        />
        <span className="truncate">{modelLabel}</span>
        <ChevronDown
          className={cn(
            'size-3.5 shrink-0 transition-transform duration-150 motion-reduce:transition-none',
            modelOpen && 'rotate-180'
          )}
          aria-hidden
        />
        {showFreeBadge ? (
          <span className="pointer-events-none absolute -right-3 -top-2 whitespace-nowrap rounded-full bg-free-zone px-1.5 text-[9px] font-bold leading-[15px] text-white shadow-[0_2px_6px_rgba(0,0,0,0.15)] dark:text-[#090b12] dark:shadow-[0_2px_6px_rgba(0,0,0,0.4)]">
            畅聊中
          </span>
        ) : null}
      </button>
    </DialogPrimitive.Trigger>
  );
}
