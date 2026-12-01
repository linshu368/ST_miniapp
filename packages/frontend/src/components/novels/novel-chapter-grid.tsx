'use client';

import { ChevronLeft, Lock } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import { cn } from '@/lib/utils';

/** 每段章数：几百章的长篇分段切换，一屏能看全一段 */
const PAGE_SIZE = 50;

/**
 * 详情里的目录：像剧集选集一样的数字格子（几百章的长篇一行一章翻不完）。
 * 超过一段时顶部是「1-50」「51-100」分段，打开时停在读到的那一段；
 * 读到的章高亮，付费书试读时 lockedFrom 起的章带小锁（点了由调用方弹解锁）。
 */
export function NovelChapterGrid({
  chapterCount,
  current,
  lockedFrom = null,
  onPick,
  onBack,
}: {
  chapterCount: number;
  current: number | null;
  lockedFrom?: number | null;
  onPick: (chapterNo: number) => void;
  onBack: () => void;
}) {
  const groups = Math.ceil(chapterCount / PAGE_SIZE);
  const [group, setGroup] = useState(() =>
    current ? Math.min(groups - 1, Math.floor((current - 1) / PAGE_SIZE)) : 0
  );
  const ranges = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // 分段多时把选中的那段滚进视野
    ranges.current
      ?.querySelector<HTMLElement>('[aria-pressed="true"]')
      ?.scrollIntoView({ block: 'nearest', inline: 'center' });
  }, [group]);

  const first = group * PAGE_SIZE + 1;
  const last = Math.min(chapterCount, first + PAGE_SIZE - 1);
  return (
    <div>
      <div className="mb-2 flex items-center gap-1">
        <button
          type="button"
          onClick={onBack}
          aria-label="返回详情"
          className="-ml-2 flex size-10 items-center justify-center"
        >
          <ChevronLeft className="size-5" aria-hidden />
        </button>
        <h2 className="text-[15px] font-semibold">目录 · 共 {chapterCount} 章</h2>
      </div>
      {groups > 1 ? (
        <div
          ref={ranges}
          role="group"
          aria-label="章节分段"
          className="-mx-1 mb-3 flex gap-2 overflow-x-auto px-1 pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
          {Array.from({ length: groups }, (_, i) => {
            const from = i * PAGE_SIZE + 1;
            const to = Math.min(chapterCount, from + PAGE_SIZE - 1);
            return (
              <button
                key={i}
                type="button"
                aria-pressed={i === group}
                onClick={() => setGroup(i)}
                className={cn(
                  'min-h-9 shrink-0 rounded-full px-3.5 text-[13px] tabular-nums',
                  i === group
                    ? 'bg-primary/15 font-medium text-primary'
                    : 'bg-foreground/[0.05] text-muted-foreground'
                )}
              >
                {from}-{to}
              </button>
            );
          })}
        </div>
      ) : null}
      <div className="grid grid-cols-5 gap-2">
        {Array.from({ length: last - first + 1 }, (_, i) => first + i).map((no) => {
          const reading = no === current;
          const locked = lockedFrom !== null && no >= lockedFrom;
          return (
            <button
              key={no}
              type="button"
              onClick={() => onPick(no)}
              aria-label={`第 ${no} 章${reading ? '，读到这里' : locked ? '，需要解锁' : ''}`}
              aria-current={reading ? 'true' : undefined}
              className={cn(
                'relative flex min-h-12 items-center justify-center rounded-lg text-base font-medium tabular-nums transition active:opacity-70',
                reading ? 'bg-primary/15 text-primary' : 'bg-foreground/[0.05] text-foreground/80',
                locked && !reading && 'text-foreground/45'
              )}
            >
              {no}
              {reading ? (
                <span
                  aria-hidden
                  className="absolute bottom-1.5 left-1/2 size-1 -translate-x-1/2 rounded-full bg-primary"
                />
              ) : locked ? (
                <Lock aria-hidden className="absolute bottom-1 right-1 size-2.5 opacity-70" />
              ) : null}
            </button>
          );
        })}
      </div>
    </div>
  );
}
