'use client';

import type { NovelContinueReading } from '@miniapp/shared';

/** 书库顶部：上次读到哪本、第几章、读了多少，一键接着读 */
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
