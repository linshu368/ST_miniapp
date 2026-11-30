'use client';

import { Search, X } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { NovelSummary } from '@miniapp/shared';

import { Input } from '@/components/ui/input';
import { useNovelFeedQuery } from '@/lib/api/novels';
import { NovelDetailSheet } from './novel-detail-sheet';
import { NovelContinueCard, NovelHotCarousel } from './novel-hot-carousel';
import { NovelRow } from './novel-row';
import { NovelTagBar, NovelTagSheet } from './novel-tag-bar';
import { NovelToast } from './novel-toast';
import { NovelHeaderFrame } from './novel-shell-skeleton';
import {
  rememberDetailForReturn,
  takeDetailForReturn,
  useNovelScrollMemory,
} from './library-navigation';

function useDebounced(value: string, ms: number) {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(value), ms);
    return () => window.clearTimeout(timer);
  }, [value, ms]);
  return debounced;
}

/** 到底部前 600px 自动加载下一页 */
function LoadMore({ onVisible, active }: { onVisible: () => void; active: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || !active) return;
    const observer = new IntersectionObserver(
      (entries) => entries[0]?.isIntersecting && onVisible(),
      {
        rootMargin: '600px 0px',
      }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [onVisible, active]);
  return <div ref={ref} className="h-px" aria-hidden />;
}

function SearchBar({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return (
    <div className="mx-auto w-full max-w-screen-xl px-4 pb-2 pt-2 sm:px-6 lg:px-8">
      <div className="relative">
        <Search
          className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
          aria-hidden
        />
        <Input
          type="search"
          value={value}
          onChange={(event) => onChange(event.target.value)}
          placeholder="书名或标签"
          aria-label="搜索小说"
          enterKeyHint="search"
          onKeyDown={(event) => event.key === 'Enter' && event.currentTarget.blur()}
          className="h-10 rounded-full border-border bg-card pl-10 pr-10 text-foreground placeholder:text-muted-foreground/70"
        />
        {value ? (
          <button
            type="button"
            onClick={() => onChange('')}
            aria-label="清空搜索"
            className="absolute right-1 top-1 flex size-8 items-center justify-center rounded-full text-muted-foreground"
          >
            <X className="size-4" aria-hidden />
          </button>
        ) : null}
      </div>
    </div>
  );
}

function ListState({
  status,
  onRetry,
}: {
  status: 'loading' | 'error' | 'empty';
  onRetry: () => void;
}) {
  if (status === 'loading')
    return (
      <div className="space-y-3 px-4 pt-4" role="status" aria-label="正在加载小说">
        {[0, 1, 2, 3].map((i) => (
          <div
            key={i}
            className="h-20 animate-pulse rounded-xl bg-foreground/[0.04] motion-reduce:animate-none"
          />
        ))}
      </div>
    );
  return (
    <div className="px-6 py-14 text-center text-sm text-muted-foreground">
      <p role={status === 'error' ? 'alert' : undefined}>
        {status === 'error' ? '暂时没能加载小说' : '这里还没有小说'}
      </p>
      <button
        type="button"
        onClick={onRetry}
        className="mt-4 min-h-11 rounded-xl border border-border px-5 text-sm text-primary"
      >
        {status === 'error' ? '重新加载' : '看全部'}
      </button>
    </div>
  );
}

export function NovelLibrary() {
  const router = useRouter();
  const [text, setText] = useState('');
  const q = useDebounced(text.trim(), 300) || null;
  const [tag, setTag] = useState<string | null>(null);
  const [opened, setOpened] = useState<NovelSummary | null>(null);
  const [tagSheet, setTagSheet] = useState(false);

  const base = useNovelFeedQuery(null, null);
  const filtered = useNovelFeedQuery(tag, q);
  const list = tag || q ? filtered : base;
  const first = base.data?.pages[0];
  const items = useMemo(() => list.data?.pages.flatMap((page) => page.items) ?? [], [list.data]);

  useNovelScrollMemory(Boolean(first));
  useEffect(() => {
    const reopen = takeDetailForReturn('novels');
    if (reopen) setOpened(reopen);
  }, []);

  const read = useCallback(
    (id: string, chapterNo?: number, fromDetail?: NovelSummary) => {
      rememberDetailForReturn(fromDetail ?? null, 'novels');
      router.push(`/novels/${id}/read${chapterNo ? `?chapter=${chapterNo}` : ''}`);
    },
    [router]
  );
  const loadMore = useCallback(() => {
    if (list.hasNextPage && !list.isFetchingNextPage) void list.fetchNextPage();
  }, [list]);
  const pickTag = (next: string | null) => {
    setTag(next);
    setTagSheet(false);
    window.scrollTo({ top: 0, behavior: 'auto' });
  };

  return (
    <>
      <NovelHeaderFrame>
        <SearchBar value={text} onChange={setText} />
      </NovelHeaderFrame>
      {!q && first?.continue_reading ? (
        <NovelContinueCard item={first.continue_reading} onContinue={(id) => read(id)} />
      ) : null}
      {!q && first?.hot?.length ? <NovelHotCarousel novels={first.hot} onOpen={setOpened} /> : null}
      <h2 className="mx-4 mt-4 text-[15px] font-semibold">{q ? '搜索结果' : '全部小说'}</h2>
      {!q ? (
        <NovelTagBar
          tag={tag}
          quickTags={first?.top_tags ?? []}
          onChange={pickTag}
          onOpenAll={() => setTagSheet(true)}
        />
      ) : null}
      {list.isPending ? (
        <ListState status="loading" onRetry={() => void list.refetch()} />
      ) : list.isError && !items.length ? (
        <ListState status="error" onRetry={() => void list.refetch()} />
      ) : !items.length ? (
        <ListState status="empty" onRetry={() => (setText(''), pickTag(null))} />
      ) : (
        <div className="px-4 pb-4" aria-label={q ? '搜索结果' : '全部小说列表'}>
          {items.map((novel) => (
            <NovelRow key={novel.id} novel={novel} highlightTag={tag} onOpen={setOpened} />
          ))}
          <LoadMore onVisible={loadMore} active={Boolean(list.hasNextPage)} />
          {list.isFetchingNextPage ? (
            <p className="py-4 text-center text-xs text-muted-foreground">加载中…</p>
          ) : null}
        </div>
      )}
      <NovelDetailSheet
        novel={opened}
        onClose={() => setOpened(null)}
        onRead={(id, chapterNo) => read(id, chapterNo, opened ?? undefined)}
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
