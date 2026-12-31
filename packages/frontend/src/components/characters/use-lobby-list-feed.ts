'use client';

import { useMemo } from 'react';

import { useLobbyContinuationsQuery } from '@/lib/api/continuations';
import { useLobbyDiscoveryFeed } from '@/lib/api/lobby-recommendations';

/**
 * 大厅列表从哪来：平时是推荐或全部角色，分类选「续章」时换成玩家分享的续章
 * （「推荐」按接手人数，「最新」按发布时间）。角色那边照常留着，切回「全部」不用重新加载。
 */
export function useLobbyListFeed({
  continuations,
  ...input
}: Parameters<typeof useLobbyDiscoveryFeed>[0] & { continuations: boolean }) {
  const feed = useLobbyDiscoveryFeed({
    ...input,
    // 快照里记的是续章，不能拿去还原推荐列表。
    restore: continuations ? null : input.restore,
    need: continuations ? 0 : input.need,
  });
  const list = useLobbyContinuationsQuery(
    input.view.sort === 'latest' ? 'new' : 'hot',
    continuations
  );
  const data = useMemo(
    () => (list.data ? { characters: list.data.continuations } : undefined),
    [list.data]
  );
  if (!continuations) return feed;
  return {
    ...feed,
    data,
    needsRefresh: false,
    hasUnloadedTail: false,
    tailFailed: false,
    isError: list.isError && !data,
    isLoading: !data && !list.isError,
    isFetching: list.isFetching,
  };
}
