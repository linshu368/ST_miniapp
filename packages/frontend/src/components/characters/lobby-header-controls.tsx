'use client';

import type { LobbySort } from '@miniapp/shared';
import { RefreshCw, Search, X } from 'lucide-react';

import { cn } from '@/lib/utils';

const LOBBY_TABS: ReadonlyArray<{ value: LobbySort; label: string }> = [
  { value: 'recommended', label: '推荐' },
  { value: 'latest', label: '最新' },
];

/** 搜索框在加载 / 空态下也保持挂载，避免输入时焦点跳掉。 */
export function LobbySearchBar({
  query,
  onQueryChange,
  className,
}: {
  query: string;
  onQueryChange: (value: string) => void;
  className?: string;
}) {
  return (
    <div className={cn('mx-auto w-full max-w-screen-xl px-4 pb-2 pt-1 sm:px-6 lg:px-8', className)}>
      <div className="flex h-[46px] items-center rounded-[15px] border border-border bg-[linear-gradient(180deg,hsl(var(--card)),hsl(var(--muted)))] shadow-[inset_0_1px_0_rgb(255_255_255/0.04),0_10px_22px_-14px_rgb(0_0_0/0.7)] transition-colors focus-within:border-primary/40 dark:border-white/[0.07]">
        <Search
          className="ml-[15px] size-4 shrink-0 text-muted-foreground"
          strokeWidth={1.8}
          aria-hidden="true"
        />
        <input
          type="text"
          value={query}
          onChange={(e) => onQueryChange(e.target.value)}
          placeholder="角色、标签或作者"
          aria-label="搜索角色"
          className="h-full min-w-0 flex-1 bg-transparent pl-2.5 pr-3 text-sm tracking-[0.02em] text-foreground outline-none placeholder:text-muted-foreground/70"
        />
        {query ? (
          <button
            type="button"
            onClick={() => onQueryChange('')}
            aria-label="清空搜索"
            className="mr-0.5 flex size-11 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <X className="size-4" aria-hidden />
          </button>
        ) : null}
      </div>
    </div>
  );
}

interface BatchControl {
  pending: boolean;
  disabled: boolean;
  onClick: () => void;
}

/** 切换只改列表顺序，搜索词与卡片上的既有能力都保持不变。 */
export function LobbySortTabs({
  sort,
  onSelect,
  showLatestBadge,
  batch,
  className,
}: {
  sort: LobbySort;
  onSelect: (value: LobbySort) => void;
  showLatestBadge: boolean;
  batch: BatchControl | null;
  className?: string;
}) {
  return (
    <div className={cn('mx-auto w-full max-w-screen-xl px-5 sm:px-6 lg:px-8', className)}>
      <div className="flex items-center">
        <div role="tablist" aria-label="角色排序" className="flex items-center gap-[26px]">
          {LOBBY_TABS.map((tab) => {
            const active = sort === tab.value;
            return (
              <button
                key={tab.value}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => {
                  if (!active) onSelect(tab.value);
                }}
                className={cn(
                  'relative flex min-h-11 flex-col items-center justify-center gap-1.5 text-base tracking-[0.08em] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                  active
                    ? 'font-semibold text-foreground'
                    : 'font-medium text-muted-foreground hover:text-foreground'
                )}
              >
                {tab.label}
                <span
                  aria-hidden
                  className={cn('h-0.5 w-4 rounded-full', active ? 'bg-primary' : 'bg-transparent')}
                />
                {/* 角标浮在文字右上外侧，不压文字；pointer-events-none 保证点击区域完整。 */}
                {tab.value === 'latest' && showLatestBadge ? (
                  <span
                    role="status"
                    aria-label="有新角色卡"
                    className="pointer-events-none absolute left-full top-1.5 ml-0.5 text-[8.5px] font-bold leading-none tracking-[0.12em] text-primary"
                  >
                    NEW
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>
        {batch ? (
          <button
            type="button"
            aria-label="换一批推荐角色"
            aria-busy={batch.pending}
            disabled={batch.disabled}
            onClick={batch.onClick}
            className="ml-auto inline-flex min-h-11 shrink-0 items-center gap-1.5 text-[12.5px] tracking-[0.04em] text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
          >
            <RefreshCw
              className={cn('size-3.5', batch.pending && 'animate-spin motion-reduce:animate-none')}
              strokeWidth={1.7}
              aria-hidden
            />
            换一批
          </button>
        ) : null}
      </div>
      <div
        aria-hidden
        className="h-px bg-[linear-gradient(90deg,transparent,hsl(var(--primary)/0.3)_18%,hsl(var(--primary)/0.06)_85%,transparent)]"
      />
    </div>
  );
}
