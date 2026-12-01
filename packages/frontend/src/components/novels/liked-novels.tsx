'use client';

import { Heart } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { LikedNovel, NovelSummary } from '@miniapp/shared';

import { useLikedNovelsQuery } from '@/lib/api/novels';
import {
  prepareNovelsAtTag,
  rememberDetailForReturn,
  takeDetailForReturn,
} from './library-navigation';
import { NovelDetailSheet } from './novel-detail-sheet';
import { NovelRow } from './novel-row';
import { NovelToast } from './novel-toast';

/**
 * 创作 › 收藏 › 小说：喜欢过的小说，按喜欢时间倒序。
 * 防手滑：在这里点掉喜欢，这一行先变暗留着（可再点回），离开页面才消失。
 */
export function LikedNovels() {
  const router = useRouter();
  const query = useLikedNovelsQuery();
  const [opened, setOpened] = useState<NovelSummary | null>(null);
  const sentinel = useRef<HTMLDivElement>(null);
  // 本次进入页面时见过「已喜欢」的才显示：在这里点掉的留着变暗；进来前就点掉的（缓存里已是未喜欢）直接不显示
  const seenLiked = useRef(new Set<string>());
  const items: LikedNovel[] = useMemo(() => {
    const all = query.data?.pages.flatMap((page) => page.items) ?? [];
    for (const novel of all) if (novel.liked) seenLiked.current.add(novel.id);
    return all.filter((novel) => seenLiked.current.has(novel.id));
  }, [query.data]);

  useEffect(() => {
    const reopen = takeDetailForReturn('liked');
    if (reopen) setOpened(reopen);
  }, []);
  useEffect(() => {
    const el = sentinel.current;
    if (!el || !query.hasNextPage) return;
    const observer = new IntersectionObserver(
      (entries) =>
        entries[0]?.isIntersecting && !query.isFetchingNextPage && void query.fetchNextPage(),
      { rootMargin: '400px 0px' }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [query]);

  if (query.isPending)
    return (
      <div className="space-y-3" role="status" aria-label="正在读取收藏的小说">
        {[0, 1, 2].map((i) => (
          <div
            key={i}
            className="h-20 animate-pulse rounded-xl bg-secondary motion-reduce:animate-none dark:bg-white/[0.035]"
          />
        ))}
      </div>
    );
  if (query.isError && !items.length)
    return (
      <div className="rounded-2xl border border-border/70 px-5 py-10 text-center">
        <p className="text-sm text-foreground" role="alert">
          暂时没能加载收藏的小说
        </p>
        <button
          type="button"
          onClick={() => void query.refetch()}
          disabled={query.isFetching}
          className="mt-4 min-h-11 rounded-xl border border-border px-5 text-sm text-primary disabled:opacity-50"
        >
          {query.isFetching ? '重试中…' : '重新加载'}
        </button>
      </div>
    );
  if (!items.length)
    return (
      <div className="flex min-h-[280px] flex-col items-center justify-center text-center">
        <Heart className="mb-4 size-8 text-muted-foreground" strokeWidth={1.35} aria-hidden />
        <h3 className="text-sm font-medium text-foreground">喜欢的小说，收藏在这里</h3>
        <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
          点小说右边的爱心，下次就能直接回来。
        </p>
        <Link
          href="/novels"
          className="mt-5 flex min-h-11 items-center rounded-xl border border-border bg-secondary/50 px-5 text-xs text-primary"
        >
          去看小说
        </Link>
      </div>
    );
  return (
    <div aria-label="收藏的小说">
      {items.map((novel) => (
        <NovelRow
          key={novel.id}
          novel={novel}
          dimmed={!novel.liked}
          onOpen={setOpened}
          extra={
            novel.progress ? (
              <span className="text-[11px] text-primary">
                读到第 {novel.progress.chapter_no} 章
              </span>
            ) : null
          }
        />
      ))}
      <div ref={sentinel} className="h-px" aria-hidden />
      <NovelDetailSheet
        novel={opened}
        onClose={() => setOpened(null)}
        onRead={(id, chapterNo) => {
          rememberDetailForReturn(opened, 'liked');
          router.push(`/novels/${id}/read${chapterNo ? `?chapter=${chapterNo}` : ''}`);
        }}
        onTag={(tag) => {
          setOpened(null);
          prepareNovelsAtTag(tag);
          router.push('/novels');
        }}
      />
      <NovelToast />
    </div>
  );
}
