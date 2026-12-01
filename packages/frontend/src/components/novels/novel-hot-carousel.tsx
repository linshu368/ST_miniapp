'use client';

import { useRef, useState } from 'react';
import type { NovelContinueReading, NovelSummary } from '@miniapp/shared';

import { cn } from '@/lib/utils';
import { NovelRow } from './novel-row';

const PAGE = 5;

/** 热门榜：横滑分页每页 5 本，不显示喜欢数（保留喜欢按钮） */
export function NovelHotCarousel({
  novels,
  onOpen,
}: {
  novels: NovelSummary[];
  onOpen: (novel: NovelSummary) => void;
}) {
  const [page, setPage] = useState(0);
  const scroller = useRef<HTMLDivElement>(null);
  if (!novels.length) return null;
  const pages = Array.from({ length: Math.ceil(novels.length / PAGE) }, (_, i) =>
    novels.slice(i * PAGE, i * PAGE + PAGE)
  );
  return (
    <section aria-label="热门榜" className="pt-6">
      <h2 className="flex items-baseline gap-2 px-4 text-[15px] font-semibold">
        热门榜 <small className="text-[11px] font-normal text-muted-foreground">每 3 天更新</small>
      </h2>
      <div
        ref={scroller}
        onScroll={(event) => {
          const el = event.currentTarget;
          const width = (el.firstElementChild as HTMLElement | null)?.offsetWidth ?? el.clientWidth;
          setPage(Math.round(el.scrollLeft / (width + 10)));
        }}
        className="mt-2.5 flex snap-x snap-mandatory gap-2.5 overflow-x-auto px-4 pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {pages.map((items, p) => (
          <div
            key={p}
            className="w-[86%] shrink-0 snap-start rounded-2xl border border-border bg-card px-4 py-1"
          >
            {items.map((novel, i) => (
              <NovelRow
                key={novel.id}
                novel={novel}
                rank={p * PAGE + i + 1}
                showLikeCount={false}
                compact
                onOpen={onOpen}
              />
            ))}
          </div>
        ))}
      </div>
      {pages.length > 1 ? (
        <div className="mt-1.5 flex justify-center gap-1.5" aria-hidden>
          {pages.map((_, i) => (
            <span
              key={i}
              className={cn(
                'size-1.5 rounded-full',
                i === page ? 'bg-primary' : 'bg-foreground/20'
              )}
            />
          ))}
        </div>
      ) : null}
    </section>
  );
}

export function NovelContinueCard({
  item,
  onContinue,
}: {
  item: NovelContinueReading;
  onContinue: (id: string) => void;
}) {
  const { novel, progress, chapter_count } = item;
  const pct = Math.min(
    100,
    Math.round(((progress.chapter_no - 1 + progress.position) / chapter_count) * 100)
  );
  return (
    <button
      type="button"
      onClick={() => onContinue(novel.id)}
      className="mx-4 mt-4 flex w-[calc(100%-2rem)] items-center gap-3 rounded-2xl border border-border bg-card px-3.5 py-3 text-left active:opacity-90"
    >
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13px] font-semibold">继续阅读 · {novel.title}</span>
        <span className="block text-[11px] text-muted-foreground">
          第 {progress.chapter_no} 章 · 已读 {pct}%
        </span>
        <span className="mt-1.5 block h-[3px] overflow-hidden rounded-full bg-foreground/10">
          <span className="block h-full bg-primary" style={{ width: `${pct}%` }} />
        </span>
      </span>
      <span className="shrink-0 rounded-full border border-primary/40 px-3 py-1 text-xs text-primary">
        继续
      </span>
    </button>
  );
}
