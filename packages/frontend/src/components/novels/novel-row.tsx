'use client';

import { Heart } from 'lucide-react';
import { Fragment } from 'react';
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

function orderTags(tags: readonly string[], highlight?: string | null) {
  return highlight && tags.includes(highlight)
    ? [highlight, ...tags.filter((t) => t !== highlight)]
    : [...tags];
}

/** 详情里的标签：可换行、全部显示；给了 onPick 就能点，点了看这个标签下的书 */
export function NovelTagChips({
  tags,
  onPick,
}: {
  tags: readonly string[];
  onPick?: (tag: string) => void;
}) {
  if (!tags.length) return null;
  return (
    <div className="flex flex-wrap gap-1.5">
      {tags.map((tag) =>
        onPick ? (
          <button
            key={tag}
            type="button"
            onClick={() => onPick(tag)}
            aria-label={`看「${tag}」标签的小说`}
            className="flex min-h-8 items-center rounded-full border border-border px-3 text-xs text-muted-foreground active:bg-foreground/5"
          >
            {tag}
          </button>
        ) : (
          <span
            key={tag}
            className="rounded bg-foreground/[0.06] px-1.5 py-px text-[11px] text-muted-foreground"
          >
            {tag}
          </span>
        )
      )}
    </div>
  );
}

/** 列表里的标签：一行淡色文字，用点隔开；筛选中的标签排到最前并高亮，免得被截掉、看起来像没筛对 */
function NovelTagLine({
  tags,
  max,
  highlight,
}: {
  tags: readonly string[];
  max: number;
  highlight?: string | null;
}) {
  if (!tags.length) return null;
  return (
    <span className="block truncate text-xs text-muted-foreground">
      {orderTags(tags, highlight)
        .slice(0, max)
        .map((tag, i) => (
          <Fragment key={tag}>
            {i ? (
              <span className="mx-1.5 opacity-50" aria-hidden>
                ·
              </span>
            ) : null}
            <span className={tag === highlight ? 'text-primary' : undefined}>{tag}</span>
          </Fragment>
        ))}
    </span>
  );
}

/** 书单一行：书名、一行标签，右侧喜欢按钮。简介只在详情里出现，列表保持清爽。 */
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
  /** 热门榜：书名只占一行，行距收紧 */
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
        'flex w-full items-center gap-3 border-b border-foreground/[0.04] transition-opacity last:border-b-0',
        compact ? 'py-3' : 'py-4',
        dimmed && 'opacity-40'
      )}
    >
      {rank ? (
        <span
          className={cn(
            'w-5 shrink-0 text-center font-serif text-base font-bold',
            rank <= 3 ? 'text-primary' : 'text-muted-foreground/60'
          )}
        >
          {rank}
        </span>
      ) : null}
      <button
        type="button"
        onClick={() => onOpen(novel)}
        data-reply-tour="novel"
        className="flex min-w-0 flex-1 flex-col gap-1.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span
          className={cn(
            'font-serif text-base font-bold leading-snug text-foreground',
            compact ? 'truncate' : 'line-clamp-2'
          )}
        >
          {novel.title}
        </span>
        <NovelTagLine tags={novel.tags} max={rank ? 3 : 5} highlight={highlightTag} />
        {extra}
      </button>
      <NovelLikeButton novel={novel} showCount={showLikeCount} className="-mr-2" />
    </div>
  );
}
