'use client';

import { useEffect, useMemo, useState } from 'react';
import type { LobbyDirectoryQuery } from '@miniapp/shared';
import { useSearchContinuationsQuery } from '@/lib/api/continuations';
import { useFeature } from '@/lib/policy/use-feature';
import { cn } from '@/lib/utils';

type SearchType = 'all' | 'card' | 'world' | 'continuation';
const TYPES: Array<[SearchType, string]> = [
  ['all', '全部'],
  ['card', '角色'],
  ['world', '大世界'],
  ['continuation', '续章'],
];

const ZONES: Partial<Record<SearchType, LobbyDirectoryQuery['zone']>> = {
  card: 'character',
  world: 'world',
};
const MAX_LENGTH = 100;

/**
 * 大厅搜索不分区，还把续章混进结果：卡片和续章都在服务端搜，续章排在卡片后面。
 * 有词时在分类栏的位置出「全部 / 角色 / 大世界 / 续章」。停手 300ms 再搜，打字不连发请求；
 * 这 300ms 里 q 还是空的，列表先留着原来的样子。
 */
export function useLobbySearch(query: string) {
  const feature = useFeature('chat.continuation_share');
  const q = query.trim().slice(0, MAX_LENGTH);
  const [debounced, setDebounced] = useState(q);
  const [type, setType] = useState<SearchType>('all');
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(q), q ? 300 : 0);
    return () => window.clearTimeout(timer);
  }, [q]);
  const active = q ? debounced : '';
  const withContinuations = feature.enabled && (type === 'all' || type === 'continuation');
  const search = useSearchContinuationsQuery(active, feature.enabled && Boolean(active));
  const continuations = useMemo(
    () => (active && withContinuations ? (search.data?.continuations ?? []) : []),
    [active, withContinuations, search.data]
  );

  const filterBar = q ? (
    <div
      className="mx-auto flex w-full max-w-screen-xl gap-1 px-3 py-2 sm:px-6 lg:px-8"
      role="radiogroup"
    >
      {TYPES.filter(([key]) => key !== 'continuation' || feature.enabled).map(([key, label]) => (
        <button
          key={key}
          type="button"
          role="radio"
          aria-checked={type === key}
          onClick={() => {
            // 点了筛选就是打完字了，不再等停顿
            setDebounced(q);
            setType(key);
          }}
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
  return {
    /** 正在搜的词；空 = 没在搜 */
    q: active,
    zone: ZONES[type],
    continuationsOnly: Boolean(active) && feature.enabled && type === 'continuation',
    continuations,
    filterBar,
  };
}
