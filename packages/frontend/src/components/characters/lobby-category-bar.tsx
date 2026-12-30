'use client';

import { ChevronDown, MessagesSquare, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';

import {
  getLobbyCategory,
  LOBBY_CONTINUATION_CATEGORY,
  LOBBY_PRIMARY_CATEGORIES,
  LOBBY_SECONDARY_CATEGORIES,
} from '@/lib/lobby-categories';
import { useFeature } from '@/lib/policy/use-feature';
import { useTelegramBackButton } from '@/lib/telegram';
import { cn } from '@/lib/utils';

interface LobbyCategoryBarProps {
  category: string | null;
  onChange: (category: string | null) => void;
  className?: string;
}

const CHIP_BASE =
  'inline-flex h-8 shrink-0 items-center justify-center gap-1 rounded-full border px-3 text-[12.5px] tracking-[0.03em] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';
const CHIP_ACTIVE = 'border-primary/40 bg-primary/15 font-semibold text-primary';
const CHIP_IDLE =
  'border-transparent bg-foreground/[0.045] text-muted-foreground hover:text-foreground active:bg-foreground/[0.08] dark:bg-white/[0.04]';
const PANEL_CHIP_BASE =
  'flex h-8 items-center justify-center gap-1 rounded-full border text-[12.5px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';
const PANEL_CHIP_IDLE =
  'border-border/60 bg-foreground/[0.045] text-foreground/85 hover:text-foreground dark:border-white/[0.07] dark:bg-white/[0.05]';

/** 「续章」不是题材标签：带图标，收起时和后面的标签隔一条细线。 */
function ContinuationLabel() {
  return (
    <>
      <MessagesSquare className="size-3.5 shrink-0" strokeWidth={1.8} aria-hidden />
      {LOBBY_CONTINUATION_CATEGORY.label}
    </>
  );
}

export function LobbyCategoryBar({ category, onChange, className }: LobbyCategoryBarProps) {
  const [expanded, setExpanded] = useState(false);
  const close = useCallback(() => setExpanded(false), []);

  useTelegramBackButton(expanded ? close : null, 'dialog');

  useEffect(() => {
    if (!expanded) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setExpanded(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [expanded]);

  const pick = (nextId: string | null) => {
    const resolved = nextId !== null && nextId === category ? null : nextId;
    setExpanded(false);
    onChange(resolved);
  };

  return (
    <div className={cn('mx-auto w-full max-w-screen-xl px-4 sm:px-6 lg:px-8', className)}>
      {expanded ? (
        <>
          <div aria-hidden="true" onClick={close} className="fixed inset-0 z-10 bg-black/40" />
          <LobbyExpandedCategoryPanel category={category} onPick={pick} onClose={close} />
        </>
      ) : (
        <LobbyCollapsedCategoryRow
          category={category}
          onPick={pick}
          onExpand={() => setExpanded(true)}
        />
      )}
    </div>
  );
}

function LobbyCollapsedCategoryRow({
  category,
  onPick,
  onExpand,
}: {
  category: string | null;
  onPick: (categoryId: string | null) => void;
  onExpand: () => void;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const showContinuations = useFeature('chat.continuation_share').enabled;

  useEffect(() => {
    const bar = scrollRef.current;
    const activeChip = bar?.querySelector<HTMLElement>('[data-active="true"]');
    if (!bar || !activeChip) return;
    const leftEdge = Math.max(0, activeChip.offsetLeft - 24);
    const rightEdge = activeChip.offsetLeft + activeChip.offsetWidth + 28 - bar.clientWidth;
    const scrollHorizontal = (left: number) => {
      if (typeof bar.scrollTo === 'function') {
        bar.scrollTo({ left, behavior: 'smooth' });
      } else {
        bar.scrollLeft = left;
      }
    };
    if (bar.scrollLeft > leftEdge) {
      scrollHorizontal(leftEdge);
    } else if (bar.scrollLeft < rightEdge) {
      scrollHorizontal(rightEdge);
    }
  }, [category]);

  const activeDefinition = getLobbyCategory(category);
  const pinnedSecondary = activeDefinition?.tier === 'secondary' ? activeDefinition : null;

  return (
    <div role="group" aria-label="角色分类" className="flex min-w-0 items-center gap-1.5 py-2">
      <div
        ref={scrollRef}
        className="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto pr-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden [mask-image:linear-gradient(to_right,#000_0%,#000_92%,transparent_100%)] [-webkit-mask-image:linear-gradient(to_right,#000_0%,#000_92%,transparent_100%)]"
      >
        <button
          type="button"
          aria-pressed={category === null}
          data-active={category === null}
          onClick={() => onPick(null)}
          className={cn(CHIP_BASE, category === null ? CHIP_ACTIVE : CHIP_IDLE)}
        >
          全部
        </button>
        {showContinuations ? (
          <>
            <button
              type="button"
              aria-pressed={category === LOBBY_CONTINUATION_CATEGORY.id}
              data-active={category === LOBBY_CONTINUATION_CATEGORY.id}
              onClick={() => onPick(LOBBY_CONTINUATION_CATEGORY.id)}
              className={cn(
                CHIP_BASE,
                category === LOBBY_CONTINUATION_CATEGORY.id ? CHIP_ACTIVE : CHIP_IDLE
              )}
            >
              <ContinuationLabel />
            </button>
            <span aria-hidden className="mx-1 h-4 w-px shrink-0 bg-foreground/15" />
          </>
        ) : null}
        {pinnedSecondary ? (
          <button
            type="button"
            aria-pressed={true}
            aria-label={`取消分类 ${pinnedSecondary.label}`}
            data-active={true}
            onClick={() => onPick(null)}
            className={cn(CHIP_BASE, CHIP_ACTIVE, 'pr-2.5')}
          >
            {pinnedSecondary.label}
            <X className="size-3 opacity-80" aria-hidden />
          </button>
        ) : null}
        {LOBBY_PRIMARY_CATEGORIES.map((item) => {
          const active = category === item.id;
          return (
            <button
              key={item.id}
              type="button"
              aria-pressed={active}
              data-active={active}
              onClick={() => onPick(item.id)}
              className={cn(CHIP_BASE, active ? CHIP_ACTIVE : CHIP_IDLE)}
            >
              {item.label}
            </button>
          );
        })}
      </div>
      <button
        type="button"
        aria-label="展开全部分类"
        aria-expanded={false}
        onClick={onExpand}
        className="flex size-8 shrink-0 items-center justify-center rounded-full border border-border/70 bg-foreground/[0.045] text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:border-white/10 dark:bg-white/[0.05]"
      >
        <ChevronDown className="size-3.5" aria-hidden />
      </button>
    </div>
  );
}

function LobbyExpandedCategoryPanel({
  category,
  onPick,
  onClose,
}: {
  category: string | null;
  onPick: (categoryId: string | null) => void;
  onClose: () => void;
}) {
  const showContinuations = useFeature('chat.continuation_share').enabled;
  return (
    <div
      role="region"
      aria-label="全部分类面板"
      className="relative z-20 my-1.5 rounded-2xl border border-primary/25 bg-popover/95 p-3.5 shadow-2xl backdrop-blur-xl dark:bg-[#211c20]/98"
    >
      <div className="mb-2.5 flex items-center justify-between gap-2">
        <span className="text-xs font-medium tracking-wider text-muted-foreground">热门分类</span>
        <button
          type="button"
          aria-label="收起分类"
          aria-expanded={true}
          onClick={onClose}
          className="inline-flex h-8 items-center gap-1 rounded-full border border-primary/35 bg-primary/15 px-3 text-xs font-medium text-primary transition-opacity active:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          收起
          <ChevronDown className="size-3.5 rotate-180" aria-hidden />
        </button>
      </div>
      <div className="grid grid-cols-4 gap-1.5 min-[360px]:grid-cols-5">
        <button
          type="button"
          aria-pressed={category === null}
          onClick={() => onPick(null)}
          className={cn(PANEL_CHIP_BASE, category === null ? CHIP_ACTIVE : PANEL_CHIP_IDLE)}
        >
          全部
        </button>
        {showContinuations ? (
          <button
            type="button"
            aria-pressed={category === LOBBY_CONTINUATION_CATEGORY.id}
            onClick={() => onPick(LOBBY_CONTINUATION_CATEGORY.id)}
            className={cn(
              PANEL_CHIP_BASE,
              category === LOBBY_CONTINUATION_CATEGORY.id ? CHIP_ACTIVE : PANEL_CHIP_IDLE
            )}
          >
            <ContinuationLabel />
          </button>
        ) : null}
        {LOBBY_PRIMARY_CATEGORIES.map((item) => {
          const active = category === item.id;
          return (
            <button
              key={item.id}
              type="button"
              aria-pressed={active}
              onClick={() => onPick(item.id)}
              className={cn(PANEL_CHIP_BASE, active ? CHIP_ACTIVE : PANEL_CHIP_IDLE)}
            >
              {item.label}
            </button>
          );
        })}
      </div>
      <div aria-hidden="true" className="my-3 h-px bg-border/60 dark:bg-white/[0.07]" />
      <div>
        <p className="mb-2 text-xs text-muted-foreground">更多细分标签</p>
        <div className="flex flex-wrap gap-1.5">
          {LOBBY_SECONDARY_CATEGORIES.map((item) => {
            const active = category === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-pressed={active}
                onClick={() => onPick(item.id)}
                className={cn(
                  'inline-flex h-8 items-center justify-center rounded-full border px-2.5 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                  active
                    ? CHIP_ACTIVE
                    : 'border-border/50 bg-foreground/[0.035] text-muted-foreground hover:text-foreground dark:border-white/[0.06] dark:bg-white/[0.035]'
                )}
              >
                {item.label}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
