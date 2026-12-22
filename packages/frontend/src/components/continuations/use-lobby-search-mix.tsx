'use client';

import { useEffect, useMemo, useState } from 'react';
import { CONTINUATION_SEARCH_QUERY_MAX_LENGTH, type CharacterSummary } from '@miniapp/shared';
import { useSearchContinuationsQuery } from '@/lib/api/continuations';
import { useFeature } from '@/lib/policy/use-feature';
import { cn } from '@/lib/utils';

type SearchType = 'all' | 'card' | 'continuation';
const TYPES: Array<[SearchType, string]> = [
  ['all', '全部'],
  ['card', '角色'],
  ['continuation', '续章'],
];

/**
 * 大厅搜索把续章混进结果：角色卡照旧在本地匹配，续章走服务端搜（卡名、标题、分享者），排在角色卡后面。
 * 有词时在分类栏的位置出「全部 / 角色 / 续章」。停手 300ms 再搜，打字不连发请求。
 */
export function useLobbySearchMix(cards: CharacterSummary[], query: string) {
  const feature = useFeature('chat.continuation_share');
  const q = query.trim().slice(0, CONTINUATION_SEARCH_QUERY_MAX_LENGTH);
  const [debounced, setDebounced] = useState(q);
  const [type, setType] = useState<SearchType>('all');
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(q), 300);
    return () => window.clearTimeout(timer);
  }, [q]);
  const search = useSearchContinuationsQuery(debounced, feature.enabled && Boolean(q));
  const found = useMemo(() => search.data?.continuations ?? [], [search.data]);
  const items = useMemo(() => {
    if (!q || !feature.enabled) return cards;
    if (type === 'card') return cards;
    if (type === 'continuation') return found;
    return [...cards, ...found];
  }, [q, feature.enabled, type, cards, found]);

  const filterBar =
    q && feature.enabled ? (
      <div
        className="mx-auto flex w-full max-w-screen-xl gap-1 px-3 pb-2 sm:px-6 lg:px-8"
        role="radiogroup"
      >
        {TYPES.map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="radio"
            aria-checked={type === key}
            onClick={() => setType(key)}
            className={cn(
              'min-h-9 rounded-full px-3.5 text-[13px]',
              type === key ? 'bg-foreground text-background' : 'text-muted-foreground'
            )}
          >
            {label}
          </button>
        ))}
      </div>
    ) : null;
  return { items, filterBar };
}
