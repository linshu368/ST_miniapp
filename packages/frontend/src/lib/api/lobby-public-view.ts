'use client';

import { useEffect, useLayoutEffect, useMemo, useState } from 'react';
import { LOBBY_ROTATION_HEAD_SIZE, type GetCharactersData } from '@miniapp/shared';

import type { LobbyReturnSnapshot } from '@/lib/lobby-return';
import { usePublicLobbyHead } from './characters';

/**
 * 个人批次没来得及到时先看的公共首屏。先画出来的那份管到这次浏览结束，
 * 迟到的个人批次留到下次；从对话返回时按原来的 id 校准，不换成今天的前 12 张。
 */
export function useLobbyPublicView({
  active,
  restore,
  privateHeadReady,
  settled,
}: {
  active: boolean;
  /** 离开时看的就是公共首屏，这次返回要还原它 */
  restore: LobbyReturnSnapshot | undefined;
  privateHeadReady: boolean;
  settled: boolean;
}) {
  const [hedge, setHedge] = useState(false);
  const [frozen, setFrozen] = useState<{ data: GetCharactersData; checkedAt: number }>();
  useEffect(() => {
    if (!active || privateHeadReady || frozen) return;
    const timer = window.setTimeout(() => setHedge(true), 450);
    return () => window.clearTimeout(timer);
  }, [active, privateHeadReady, frozen]);

  const restoring = active && restore !== undefined;
  const needed = active && (restoring || (!privateHeadReady && (hedge || settled)));
  const restoredHead = restoring ? restore.publicHead : undefined;
  const restoreIds = useMemo(
    () => (restoring ? restore.loadedCharacterIds.slice(0, LOBBY_ROTATION_HEAD_SIZE) : undefined),
    [restoring, restore]
  );
  const checkRestoredHead = useMemo(
    () => restoring && (!restoredHead || Date.now() - restoredHead.checkedAt >= 30 * 60_000),
    [restoring, restoredHead]
  );
  // Recheck the original IDs, not today's top 12. An empty verified head alone means the
  // old anchor is no longer restorable; then fall forward to the current public head.
  const returnQuery = usePublicLobbyHead(
    needed && checkRestoredHead && !!restoreIds?.length,
    restoreIds ?? []
  );
  const returned =
    restoring && returnQuery.isFetchedAfterMount && !returnQuery.isError
      ? returnQuery.data
      : undefined;
  const replaced = returned?.characters.length === 0;
  const publicQuery = usePublicLobbyHead(
    needed && (replaced || (!restoring && !frozen)),
    undefined,
    replaced
  );
  const restoredSource = useMemo(
    () => (restoredHead ? { characters: restoredHead.cards } : undefined),
    [restoredHead]
  );
  const source = restoring ? (restoredSource ?? returnQuery.data) : publicQuery.data;
  const view = active
    ? replaced
      ? publicQuery.isFetchedAfterMount
        ? publicQuery.data
        : undefined
      : (returned ?? frozen?.data ?? (needed ? source : undefined))
    : undefined;
  const checkedAt = replaced
    ? publicQuery.dataUpdatedAt
    : returned
      ? returnQuery.dataUpdatedAt
      : (frozen?.checkedAt ?? restoredHead?.checkedAt ?? publicQuery.dataUpdatedAt);
  useLayoutEffect(() => {
    if (view && (view !== frozen?.data || checkedAt !== frozen.checkedAt))
      setFrozen({ data: view, checkedAt });
  }, [view, checkedAt, frozen]);

  const kept = restoring && !replaced ? restore : undefined;
  const ids = useMemo(
    () => view && (kept?.loadedCharacterIds ?? view.characters.map((card) => card.id)),
    [view, kept]
  );
  return {
    view,
    checkedAt,
    ids,
    /** 首屏满 12 张，后面多半还有；真有没有要等目录回来 */
    mayHaveMore:
      !!view &&
      (view.characters.length >= LOBBY_ROTATION_HEAD_SIZE ||
        (!!kept &&
          (restoredHead?.hasTail === true ||
            kept.loadedCharacterIds.length >= LOBBY_ROTATION_HEAD_SIZE))),
    isError: active && (publicQuery.isError || returnQuery.isError) && (restoring || settled),
    reset: () => {
      setFrozen(undefined);
      setHedge(false);
    },
  };
}
