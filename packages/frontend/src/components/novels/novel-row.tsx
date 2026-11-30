'use client';

import { Heart } from 'lucide-react';
import { formatNovelLikeCount, type NovelSummary } from '@miniapp/shared';

import { useNovelLike } from '@/lib/api/novels';
import { cn } from '@/lib/utils';

/** 喜欢按钮（= 收藏）：热区 48px，点它不会打开详情；列表、详情、阅读页共用 */
export function NovelLikeButton({
  novel,
  showCount = true,
  className,
  idleClassName = 'text-foreground/75',
}: {
  novel: Pick<NovelSummary, 'id' | 'liked' | 'like_count'>;
  showCount?: boolean;
  className?: string;
  /** 未喜欢时的颜色；阅读页按背景色用 text-current */
  idleClassName?: string;
}) {
  const toggle = useNovelLike();
  return (
    <button
      type="button"
      aria-label={novel.liked ? '取消喜欢' : '喜欢'}
      aria-pressed={novel.liked}
      onClick={(event) => {
        event.stopPropagation();
        toggle(novel);
      }}
      className={cn(
        'flex min-h-12 min-w-12 shrink-0 flex-col items-center justify-center gap-0.5 rounded-xl text-xs font-semibold transition-colors active:bg-foreground/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        className,
        novel.liked ? 'text-primary' : idleClassName
      )}
    >
      <Heart
        className={cn('size-5', novel.liked && 'fill-current')}
        strokeWidth={1.7}
        aria-hidden
      />
      {showCount ? <span>{formatNovelLikeCount(novel.like_count)}</span> : null}
    </button>
  );
}

/** 标签一行；筛选中的标签排到最前并高亮，免得它被截掉、看起来像没筛对 */
export function NovelTags({
  tags,
  max,
  highlight,
}: {
  tags: readonly string[];
  max: number;
  highlight?: string | null;
}) {
  if (!tags.length) return null;
  const ordered =
    highlight && tags.includes(highlight)
      ? [highlight, ...tags.filter((t) => t !== highlight)]
      : tags;
  return (
    <div className="flex gap-1.5 overflow-hidden">
      {ordered.slice(0, max).map((tag) => (
        <span
          key={tag}
          className={cn(
            'shrink-0 rounded px-1.5 py-px text-[11px]',
            tag === highlight
              ? 'bg-primary/15 text-primary'
              : 'bg-foreground/[0.06] text-muted-foreground'
          )}
        >
          {tag}
        </span>
      ))}
    </div>
  );
}

/** 书单一行：书名一行、简介两行、标签一行，右侧喜欢按钮 */
export function NovelRow({
  novel,
  rank,
  showLikeCount = true,
  dimmed = false,
  compact = false,
  highlightTag,
  onOpen,
  extra,
}: {
  novel: NovelSummary;
  rank?: number;
  showLikeCount?: boolean;
  dimmed?: boolean;
  compact?: boolean;
  highlightTag?: string | null;
  onOpen: (novel: NovelSummary) => void;
  extra?: React.ReactNode;
}) {
  return (
    <div
      role="group"
      aria-label={novel.title}
      className={cn(
        'flex w-full items-start gap-3 border-b border-foreground/[0.05] py-3 transition-opacity last:border-b-0',
        dimmed && 'opacity-40'
      )}
    >
      {rank ? (
        <span
          className={cn(
            'w-6 shrink-0 pt-0.5 text-center font-serif text-lg font-bold leading-tight',
            rank <= 3 ? 'text-primary' : 'text-muted-foreground/70'
          )}
        >
          {rank}
        </span>
      ) : null}
      <button
        type="button"
        onClick={() => onOpen(novel)}
        className="flex min-w-0 flex-1 flex-col gap-1.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span className="truncate font-serif text-base font-bold leading-snug text-foreground">
          {novel.title}
        </span>
        <span
          className={cn(
            'text-[13px] leading-relaxed text-foreground/70',
            compact ? 'line-clamp-1 text-xs' : 'line-clamp-2'
          )}
        >
          {novel.summary}
        </span>
        <NovelTags tags={novel.tags} max={rank ? 3 : 4} highlight={highlightTag} />
        {extra}
      </button>
      <NovelLikeButton novel={novel} showCount={showLikeCount} className="-mr-2 self-center" />
    </div>
  );
}
