'use client';

import { useEffect, useRef, useState } from 'react';
import { ChevronDown, Loader2 } from 'lucide-react';
import {
  CARD_MOD_CONTENT_FILTERS,
  CARD_MOD_SORTS,
  type CardModContentFilter,
  type CardModSort,
} from '@miniapp/shared';
import { EditorSheet, SheetRow } from '@/components/advanced-editor/editor-sheet';
import { useCardModMarketQuery } from '@/lib/api/card-mods';
import { cn } from '@/lib/utils';
import { Loaded, ModCards, Nothing } from './mod-lists';
import { CONTENT_NAME, SORT_NAME } from './mod-text';
import type { ModDesk } from './use-mod-desk';

export type MarketKind = 'general' | 'card';
/** 市场的筛选放在外层：切到别的页签再回来还在 */
export interface MarketPick {
  kind: MarketKind;
  sort: CardModSort;
  has: CardModContentFilter | null;
  tag: string | null;
}
export const FIRST_PICK: MarketPick = { kind: 'general', sort: 'score', has: null, tag: null };
const SEARCH_DELAY_MS = 300;

export function ModMarket({
  desk,
  characterId,
  search,
  pick,
  onPick,
}: {
  desk: ModDesk;
  /** 在哪张卡的对话里；市场页不分卡，是 null */
  characterId: string | null;
  search: string;
  pick: MarketPick;
  onPick: (patch: Partial<MarketPick>) => void;
}) {
  const word = useSettled(search.trim());
  const query = useCardModMarketQuery({
    kind: characterId ? pick.kind : 'general',
    character_id: characterId ?? undefined,
    q: word,
    sort: pick.sort,
    has: pick.has ?? undefined,
    tag: pick.tag ?? undefined,
  });
  const pages = query.data?.pages;
  const first = pages?.[0];
  const counts = first?.counts;
  const narrowed = Boolean(word || pick.has || pick.tag);
  return (
    <>
      {characterId ? (
        <div
          role="tablist"
          aria-label="市场分类"
          className="mb-2.5 inline-flex rounded-full border border-border bg-card p-[3px]"
        >
          {(['general', 'card'] as const).map((kind) => (
            <button
              key={kind}
              type="button"
              role="tab"
              aria-selected={kind === pick.kind}
              onClick={() => onPick({ kind, tag: null })}
              className={cn(
                'min-h-8 rounded-full px-3.5 text-[12.5px] text-muted-foreground',
                kind === pick.kind && 'bg-primary/10 font-semibold text-primary'
              )}
            >
              {kind === 'general' ? '通用' : '本作品专用'} {counts?.[kind] ?? ''}
            </button>
          ))}
        </div>
      ) : null}
      <MarketFilters pick={pick} tags={first?.tags ?? []} onPick={onPick} />
      <Loaded query={{ ...query, data: pages }}>
        {(loaded) => {
          const items = loaded.flatMap((page) => page.items);
          return (
            <div className={cn(query.isPlaceholderData && 'opacity-60')}>
              {items.length ? (
                <ModCards
                  items={items}
                  desk={desk}
                  onTag={(tag) => onPick({ tag: pick.tag === tag ? null : tag })}
                />
              ) : (
                <Nothing>{narrowed ? '没有找到' : '还没有人发布，来做第一个'}</Nothing>
              )}
              {query.hasNextPage ? (
                <MoreOnScroll
                  loading={query.isFetchingNextPage}
                  failed={query.isFetchNextPageError}
                  onMore={() => void query.fetchNextPage()}
                />
              ) : null}
            </div>
          );
        }}
      </Loaded>
    </>
  );
}

function MarketFilters({
  pick,
  tags,
  onPick,
}: {
  pick: MarketPick;
  tags: string[];
  onPick: (patch: Partial<MarketPick>) => void;
}) {
  const [sheet, setSheet] = useState<'sort' | 'has' | null>(null);
  const close = () => setSheet(null);
  // 选中的标签可能不在热门里，也要看得到、点得掉
  const shown = pick.tag && !tags.includes(pick.tag) ? [pick.tag, ...tags] : tags;
  return (
    <div className="-mx-4 flex gap-1.5 overflow-x-auto px-4 pb-1 [scrollbar-width:none]">
      <FilterChip on={pick.sort !== 'score'} menu onClick={() => setSheet('sort')}>
        {SORT_NAME[pick.sort]}
      </FilterChip>
      <FilterChip on={pick.has !== null} menu onClick={() => setSheet('has')}>
        {pick.has ? `含${CONTENT_NAME[pick.has]}` : '内容'}
      </FilterChip>
      {shown.length ? <i aria-hidden className="mx-0.5 my-2 w-px shrink-0 bg-border" /> : null}
      {shown.map((tag) => (
        <FilterChip
          key={tag}
          on={tag === pick.tag}
          onClick={() => onPick({ tag: tag === pick.tag ? null : tag })}
        >
          {tag}
        </FilterChip>
      ))}
      {sheet === 'sort' ? (
        <EditorSheet title="排序" onClose={close}>
          {CARD_MOD_SORTS.map((sort) => (
            <SheetRow
              key={sort}
              selected={sort === pick.sort}
              onClick={() => {
                onPick({ sort });
                close();
              }}
            >
              {SORT_NAME[sort]}
            </SheetRow>
          ))}
        </EditorSheet>
      ) : null}
      {sheet === 'has' ? (
        <EditorSheet title="内容" onClose={close}>
          {[null, ...CARD_MOD_CONTENT_FILTERS].map((has) => (
            <SheetRow
              key={has ?? 'all'}
              selected={has === pick.has}
              onClick={() => {
                onPick({ has });
                close();
              }}
            >
              {has ? `含${CONTENT_NAME[has]}` : '全部'}
            </SheetRow>
          ))}
        </EditorSheet>
      ) : null}
    </div>
  );
}

function FilterChip({
  on,
  menu,
  onClick,
  children,
}: {
  on: boolean;
  /** 点了弹出选单，而不是直接切换 */
  menu?: boolean;
  onClick: () => void;
  children: string;
}) {
  return (
    <button
      type="button"
      aria-pressed={menu ? undefined : on}
      aria-haspopup={menu ? 'dialog' : undefined}
      onClick={onClick}
      className={cn(
        'inline-flex min-h-9 shrink-0 items-center gap-1 rounded-full border px-3 text-[12.5px]',
        on
          ? 'border-primary/50 bg-primary/10 text-primary'
          : 'border-border bg-card text-muted-foreground'
      )}
    >
      {children}
      {menu ? <ChevronDown className="size-3.5" aria-hidden /> : null}
    </button>
  );
}

/** 快滑到底时接着取下一页；没取到就留一个能点的字。 */
function MoreOnScroll({
  loading,
  failed,
  onMore,
}: {
  loading: boolean;
  failed: boolean;
  onMore: () => void;
}) {
  const mark = useRef<HTMLDivElement>(null);
  const more = useRef(onMore);
  more.current = onMore;
  useEffect(() => {
    if (!mark.current || loading || failed) return;
    const watcher = new IntersectionObserver(([entry]) => entry?.isIntersecting && more.current(), {
      rootMargin: '400px',
    });
    watcher.observe(mark.current);
    return () => watcher.disconnect();
  }, [loading, failed]);
  return (
    <div ref={mark} className="flex min-h-12 items-center justify-center text-muted-foreground">
      {loading ? <Loader2 className="size-5 animate-spin" aria-label="加载中" /> : null}
      {failed && !loading ? (
        <button type="button" onClick={onMore} className="min-h-11 px-4 text-[13px] text-primary">
          没加载出来，点这里重试
        </button>
      ) : null}
    </div>
  );
}

/** 停手一会儿再搜，不逐字发请求 */
function useSettled(value: string): string {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(value), value ? SEARCH_DELAY_MS : 0);
    return () => window.clearTimeout(timer);
  }, [value]);
  return settled;
}
