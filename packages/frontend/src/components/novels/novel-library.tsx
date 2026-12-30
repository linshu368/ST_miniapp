'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { NovelFeedZone, NovelSummary } from '@miniapp/shared';

import { useNovelFeedQuery } from '@/lib/api/novels';
import { markCriticalSettled } from '@/lib/entry-phase';
import { usePageReady } from '@/lib/perf/page-ready';
import { startPendingAction, trackInstantInteraction } from '@/lib/perf/action-tracker';
import { useTelegramBackButton } from '@/lib/telegram';
import { cn } from '@/lib/utils';
import { NovelDetailSheet } from './novel-detail-sheet';
import { NovelContinueCard } from './novel-continue-card';
import { ListState, LoadMore, SearchBar, useDebounced, useListAnchor } from './novel-library-parts';
import { NovelRow } from './novel-row';
import { NovelTagBar, NovelTagSheet } from './novel-tag-bar';
import { NovelToast } from './novel-toast';
import { NovelHeaderFrame } from './novel-shell-skeleton';
import { useWarmImagePlaza } from '@/components/image-plaza/use-warm-image-plaza';
import {
  readNovelFilter,
  rememberNovelFilter,
  rememberNovelsSection,
  useNovelScrollMemory,
} from './library-navigation';

/** 专区、标签与搜索词：记在本次会话里，从阅读页回来还是同一份列表；搜索时搜全库、不叠加标签（标签条此时隐藏） */
function useLibraryFilter() {
  const [initial] = useState(readNovelFilter);
  const [zone, setZone] = useState<NovelFeedZone>(initial.zone);
  const [text, setText] = useState(initial.text);
  const [tag, setTag] = useState<string | null>(initial.tag);
  const debounced = useDebounced(text.trim(), 300);
  // 输入时防抖；清空立刻生效（清空后马上回到原来的页面）
  const q = text.trim() ? debounced || null : null;
  useEffect(() => rememberNovelFilter({ zone, tag, text }), [zone, tag, text]);
  return { zone, setZone, text, setText, tag, setTag, q };
}

export function NovelLibrary() {
  const router = useRouter();
  const { zone, setZone, text, setText, tag, setTag, q } = useLibraryFilter();
  const [opened, setOpened] = useState<NovelSummary | null>(null);
  const [tagSheet, setTagSheet] = useState(false);
  const { heading, headerHeight, toListStart } = useListAnchor();
  useEffect(() => rememberNovelsSection('novels'), []);
  useWarmImagePlaza();

  const base = useNovelFeedQuery(zone, null, null);
  const filtered = useNovelFeedQuery(zone, q ? null : tag, q);
  const list = tag || q ? filtered : base;
  const first = base.data?.pages[0];
  const items = useMemo(() => list.data?.pages.flatMap((page) => page.items) ?? [], [list.data]);
  const listReady = list.data !== undefined;
  usePageReady('/novels', listReady, false, list.isError);
  useEffect(() => {
    if (listReady || list.isError) markCriticalSettled();
  }, [listReady, list.isError]);
  useNovelScrollMemory(Boolean(list.data) && !list.isPlaceholderData);
  // 换标签 / 搜索词后（页面已按新筛选排好）：清空搜索回到页面顶部，其余回到列表开头（没翻过就不动）
  const lastFilter = useRef({ zone, q, tag });
  useLayoutEffect(() => {
    const prev = lastFilter.current;
    if (prev.zone === zone && prev.q === q && prev.tag === tag) return;
    lastFilter.current = { zone, q, tag };
    if (prev.q && !q && !tag) window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
    else toListStart();
  }, [zone, q, tag, toListStart]);
  useTelegramBackButton(text ? () => setText('') : null, 'page');

  const read = useCallback(
    (id: string, chapterNo?: number) => {
      startPendingAction('novel_start_read', { route: '/novels' });
      router.push(`/novels/${id}/read${chapterNo ? `?chapter=${chapterNo}` : ''}`);
    },
    [router]
  );
  const pickTag = (next: string | null) => {
    trackInstantInteraction('novel_filter_change', '/novels');
    setTag(next);
    setTagSheet(false);
  };

  return (
    <>
      <NovelHeaderFrame>
        <SearchBar value={text} onChange={setText} />
      </NovelHeaderFrame>
      {!q && first?.continue_reading ? (
        <NovelContinueCard item={first.continue_reading} onContinue={(id) => read(id)} />
      ) : null}
      <div ref={heading} className="mx-4 mt-6">
        {q ? (
          <h2 className="mt-1 text-[15px] font-semibold">搜索结果</h2>
        ) : (
          <NovelZoneSwitch
            zone={zone}
            onChange={(next) => {
              trackInstantInteraction('novel_filter_change', '/novels');
              setZone(next);
            }}
          />
        )}
      </div>
      {!q ? (
        // 标签条吸在顶栏下：翻到列表深处也能直接换标签
        <div className="sticky z-20 bg-background pb-1" style={{ top: headerHeight }}>
          <NovelTagBar
            tag={tag}
            quickTags={first?.top_tags ?? []}
            onChange={pickTag}
            onOpenAll={() => setTagSheet(true)}
          />
        </div>
      ) : null}
      <LibraryList
        list={list}
        items={items}
        q={q}
        zone={zone}
        tag={tag}
        onOpen={(item) => {
          trackInstantInteraction('novel_open_detail', '/novels');
          setOpened(item);
        }}
        onClearSearch={() => setText('')}
        onClearTag={() => pickTag(null)}
      />
      <NovelDetailSheet
        novel={opened}
        onClose={() => setOpened(null)}
        onRead={read}
        onTag={(next) => {
          setOpened(null);
          setText('');
          pickTag(next);
        }}
      />
      <NovelTagSheet
        open={tagSheet}
        tag={tag}
        onPick={pickTag}
        onClose={() => setTagSheet(false)}
      />
      <NovelToast />
    </>
  );
}

type FeedQuery = ReturnType<typeof useNovelFeedQuery>;

/** 列表本体：加载 / 失败 / 空 / 书单；换筛选时旧列表变淡留着，新结果到了再换 */
function LibraryList({
  list,
  items,
  q,
  zone,
  tag,
  onOpen,
  onClearSearch,
  onClearTag,
}: {
  list: FeedQuery;
  items: NovelSummary[];
  q: string | null;
  zone: NovelFeedZone;
  tag: string | null;
  onOpen: (novel: NovelSummary) => void;
  onClearSearch: () => void;
  onClearTag: () => void;
}) {
  const stale = list.isPlaceholderData;
  const loadMore = useCallback(() => {
    if (list.hasNextPage && !list.isFetchingNextPage) void list.fetchNextPage();
  }, [list]);
  if (list.isPending) return <ListState status="loading" />;
  if (list.isError && !items.length)
    return (
      <ListState
        status="error"
        text="暂时没能加载小说"
        actionLabel={list.isFetching ? '重试中…' : '重新加载'}
        onAction={() => void list.refetch()}
      />
    );
  if (!items.length)
    return (
      <ListState
        status="empty"
        text={
          q ? `没找到和「${q}」有关的小说` : tag ? `「${tag}」下暂时没有小说` : '这里还没有小说'
        }
        actionLabel={q ? '清空搜索' : tag ? '看全部' : undefined}
        onAction={q ? onClearSearch : onClearTag}
      />
    );
  return (
    <div
      className={cn('px-4 pb-4 transition-opacity', stale && 'opacity-50')}
      aria-label={q ? '搜索结果' : ZONE_LABEL[zone] + '列表'}
      aria-busy={stale}
    >
      <div className="pc:grid pc:grid-cols-2 pc:gap-x-8">
        {items.map((novel) => (
          <NovelRow key={novel.id} novel={novel} highlightTag={q ? null : tag} onOpen={onOpen} />
        ))}
      </div>
      <LoadMore onVisible={loadMore} active={Boolean(list.hasNextPage) && !stale} />
      {list.isFetchingNextPage ? (
        <p className="py-4 text-center text-xs text-muted-foreground">加载中…</p>
      ) : !list.hasNextPage && items.length > 5 ? (
        <p className="py-5 text-center text-[11px] text-muted-foreground/70">— 到底了 —</p>
      ) : null}
    </div>
  );
}

const ZONE_LABEL: Record<NovelFeedZone, string> = { free: '免费畅读', popular: '人气精选' };
const ZONES: NovelFeedZone[] = ['free', 'popular'];

/** 书库专区：免费畅读（默认，没有付费书）/ 人气精选（全部书，收藏多的靠前） */
function NovelZoneSwitch({
  zone,
  onChange,
}: {
  zone: NovelFeedZone;
  onChange: (zone: NovelFeedZone) => void;
}) {
  return (
    <div
      role="group"
      aria-label="小说专区"
      className="grid grid-cols-2 gap-1 rounded-full bg-foreground/[0.05] p-1"
    >
      {ZONES.map((item) => (
        <button
          key={item}
          type="button"
          aria-pressed={item === zone}
          onClick={() => onChange(item)}
          className={cn(
            'min-h-9 rounded-full text-sm transition-colors',
            item === zone
              ? 'bg-primary/15 font-semibold text-primary'
              : 'text-muted-foreground active:opacity-70'
          )}
        >
          {ZONE_LABEL[item]}
        </button>
      ))}
    </div>
  );
}
