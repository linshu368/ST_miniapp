'use client';

import type { LobbySort } from '@miniapp/shared';
import { RefreshCw, Search, Sparkles, Undo2, X } from 'lucide-react';
import Link from 'next/link';

import { cn } from '@/lib/utils';

const LOBBY_TABS: ReadonlyArray<{ value: LobbySort; label: string }> = [
  { value: 'recommended', label: '推荐' },
  { value: 'daily', label: '日榜' },
  { value: 'weekly', label: '周榜' },
  { value: 'monthly', label: '月榜' },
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
          placeholder="名字、标签或作者"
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
  onPrepare,
  showLatestBadge,
  batch,
  className,
}: {
  sort: LobbySort;
  onSelect: (value: LobbySort) => void;
  /** 手指刚碰到、还没松开 */
  onPrepare: (value: LobbySort) => void;
  showLatestBadge: boolean;
  batch: BatchControl | null;
  className?: string;
}) {
  return (
    <div
      className={cn(
        'mx-auto w-full max-w-screen-xl px-4 min-[360px]:px-5 sm:px-6 lg:px-8',
        className
      )}
    >
      <div className="flex items-center">
        {/* 五个标签加「换一批」要在 320 宽放下，间距随屏宽收；间距算进按钮里，标签挨近了也不容易点错。 */}
        <div
          role="tablist"
          aria-label="角色排序"
          className="-mx-[calc(var(--tab-gap)/2)] flex items-center [--tab-gap:clamp(8px,calc(14.3vw_-_38px),26px)]"
        >
          {LOBBY_TABS.map((tab) => {
            const active = sort === tab.value;
            return (
              <button
                key={tab.value}
                type="button"
                role="tab"
                aria-selected={active}
                onPointerDown={active ? undefined : () => onPrepare(tab.value)}
                onClick={() => {
                  if (!active) onSelect(tab.value);
                }}
                className={cn(
                  'flex min-h-11 shrink-0 flex-col items-center justify-center gap-1.5 whitespace-nowrap px-[calc(var(--tab-gap)/2)] text-base min-[360px]:tracking-[0.08em] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                  active
                    ? 'font-semibold text-foreground'
                    : 'font-medium text-muted-foreground hover:text-foreground'
                )}
              >
                <span className="relative">
                  {tab.label}
                  {/* 角标浮在文字右上外侧，不压文字；pointer-events-none 保证点击区域完整。 */}
                  {tab.value === 'latest' && showLatestBadge ? (
                    <span
                      role="status"
                      aria-label="有新角色卡"
                      className="pointer-events-none absolute -top-1 left-full ml-0.5 text-[8.5px] font-bold leading-none tracking-[0.12em] text-primary"
                    >
                      NEW
                    </span>
                  ) : null}
                </span>
                <span
                  aria-hidden
                  className={cn('h-0.5 w-4 rounded-full', active ? 'bg-primary' : 'bg-transparent')}
                />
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

export interface LobbyBatchNoticeState {
  message: string;
  undoId?: string;
  retry?: 'refresh' | 'undo';
}

export function LobbyBatchNotice({
  notice,
  pending,
  onAction,
}: {
  notice: LobbyBatchNoticeState;
  pending: boolean;
  onAction: (action: 'refresh' | 'undo', undoId?: string) => void;
}) {
  return (
    <div
      role="status"
      className="fixed inset-x-4 bottom-[calc(var(--app-nav-space)+0.75rem)] z-40 mx-auto flex max-w-sm items-center justify-between gap-3 rounded-2xl border border-border bg-popover/95 px-4 py-1.5 text-[12px] text-foreground shadow-lg backdrop-blur-xl dark:border-white/10 dark:bg-[#242125]/95"
    >
      <span>{notice.message}</span>
      {notice.retry ? (
        <button
          type="button"
          disabled={pending}
          onClick={() => onAction(notice.retry!, notice.undoId)}
          className="min-h-11 shrink-0 rounded-lg px-2 font-medium text-primary disabled:opacity-50"
        >
          重试
        </button>
      ) : notice.undoId ? (
        <button
          type="button"
          disabled={pending}
          onClick={() => onAction('undo', notice.undoId)}
          className="inline-flex min-h-11 shrink-0 items-center gap-1 rounded-lg px-2 font-medium text-primary disabled:opacity-50"
        >
          <Undo2 className="size-3.5" aria-hidden />
          撤回
        </button>
      ) : null}
    </div>
  );
}

export function LobbyFilteredEmpty({
  query,
  categoryLabel,
  onClearCategory,
  className,
}: {
  query: string;
  categoryLabel: string | null;
  onClearCategory: () => void;
  className?: string;
}) {
  const trimmed = query.trim();
  return (
    <div
      className={cn(
        'mx-auto flex max-w-screen-xl flex-col items-center gap-2 px-4 py-10 sm:px-6 lg:px-8',
        className
      )}
    >
      <p className="text-center text-[13px] text-muted-foreground">
        {trimmed
          ? `没有匹配「${trimmed}」的角色`
          : categoryLabel
            ? `「${categoryLabel}」下暂时没有角色`
            : '暂时没有匹配的角色'}
      </p>
      <p className="text-center text-xs text-muted-foreground">换个名字或标签，或者许个愿</p>
      <div className="mt-2 flex flex-wrap items-center justify-center gap-2.5">
        {!trimmed && categoryLabel ? (
          <button
            type="button"
            onClick={onClearCategory}
            className="inline-flex min-h-11 items-center rounded-full border border-border px-4 text-sm text-foreground transition-colors hover:bg-secondary"
          >
            查看全部角色
          </button>
        ) : null}
        <Link
          href="/wishes?from=characters&compose=1"
          className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-primary/20 bg-primary/10 px-5 text-sm text-primary"
        >
          <Sparkles className="size-4" aria-hidden />
          许个愿，让创作者看见
        </Link>
      </div>
    </div>
  );
}
