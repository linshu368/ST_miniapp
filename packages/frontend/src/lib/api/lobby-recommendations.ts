'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  LOBBY_DIRECTORY_HEAD_SIZE,
  type LobbyRecommendationData,
  type LobbyRecommendationExposures,
  type LobbyRecommendationExposuresData,
} from '@miniapp/shared';
import {
  canReuseLobbyBatch,
  checkedLobbyReadFrame,
  lobbyEntryRequest,
  lobbyViewerScope,
  markLobbyVisit,
  needsLobbyHeadCheck,
  readLobbyRecommendation,
  rememberLobbyRecommendation,
} from '@/lib/lobby-recommendation-state';
import { apiClient } from './client';
import {
  requestRecommendation,
  ENTRY_RECOMMENDATION_TIMEOUT_MS,
} from './lobby-recommendation-request';
import { useLobbyRecommendationChange } from './lobby-recommendation-change';
import { rememberLobbyCards, useLobbyCards } from './lobby-cards';
import { isPersonalLobbyView, useLobbyDirectoryQuery, type LobbyView } from './lobby-directory';
import { useLobbyPublicView } from './lobby-public-view';
import type { LobbyReturnSnapshot } from '@/lib/lobby-return';

type ReadFrame = ReturnType<typeof checkedLobbyReadFrame>;
const lastReadFrames = new Map<string, ReadFrame>();

export const lobbyRecommendationKeys = {
  viewer: (scope: string) => ['lobby-recommendation', scope] as const,
};

function hasHeadCards(batch: LobbyRecommendationData): boolean {
  return !batch.enabled || batch.head_ids.length === 0 || batch.head_cards !== undefined;
}

/** Entry identity/cache decisions stay stable for a visit; manual intents are separate. */
function useLobbyEntry(enabled: boolean, scope: string, restoreBatchId: string | null | undefined) {
  // Re-entering the recommended tab is a new visit; expiry is not a timer on an open list.
  const returningFrame = useMemo(() => {
    const frame = lastReadFrames.get(scope);
    return restoreBatchId && frame?.batch.batch_id === restoreBatchId ? frame : undefined;
  }, [scope, restoreBatchId]);
  const cachedAtEntry = useMemo(
    () => (enabled ? (returningFrame?.batch ?? readLobbyRecommendation(scope)) : undefined),
    [enabled, scope, returningFrame]
  );
  const reuseCached = useMemo(
    () =>
      canReuseLobbyBatch(cachedAtEntry, restoreBatchId) &&
      !!cachedAtEntry &&
      hasHeadCards(cachedAtEntry),
    [cachedAtEntry, restoreBatchId]
  );
  const visit = useMemo(
    () =>
      enabled
        ? {
            entry: lobbyEntryRequest(scope, restoreBatchId),
            recheck: reuseCached && needsLobbyHeadCheck(scope),
          }
        : undefined,
    [enabled, scope, restoreBatchId, reuseCached]
  );
  return { returningFrame, cachedAtEntry, reuseCached, visit };
}

/** 缓存批次存在被剥离的过期封面且入场 1.5s recheck 超时/失败时，首屏后单次 5s 补签。 */
function useRecheckCoverRecovery(
  enabled: boolean,
  timeoutRef: { current: number | undefined },
  refetch: () => Promise<unknown>
) {
  const attempted = useRef(false);
  useEffect(() => {
    if (!enabled || attempted.current) return;
    attempted.current = true;
    const timer = window.setTimeout(() => {
      timeoutRef.current = 5_000;
      void refetch();
    }, 300);
    return () => window.clearTimeout(timer);
  }, [enabled, refetch, timeoutRef]);
}

function isAwaitingNewBatch(
  enabled: boolean,
  reuseCached: boolean | undefined,
  settled: boolean,
  cachedAtEntry: LobbyRecommendationData | undefined,
  entryAction?: LobbyRecommendationData['enabled'] | string
): boolean {
  if (!enabled || reuseCached || settled) return false;
  if (cachedAtEntry === undefined || !hasHeadCards(cachedAtEntry)) return true;
  return (
    entryAction === 'open' &&
    cachedAtEntry.enabled &&
    Date.parse(cachedAtEntry.expires_at ?? '') <= Date.now()
  );
}

export function useLobbyRecommendation({
  enabled,
  restoreBatchId,
}: {
  enabled: boolean;
  restoreBatchId?: string | null;
}) {
  const client = useQueryClient();
  const scope = lobbyViewerScope();

  const key = useMemo(() => lobbyRecommendationKeys.viewer(scope), [scope]);
  const { returningFrame, cachedAtEntry, reuseCached, visit } = useLobbyEntry(
    enabled,
    scope,
    restoreBatchId
  );
  const recheck = visit?.recheck;
  const [rechecked, setRechecked] = useState<{ visit: typeof visit; frame: ReadFrame }>();
  const completedEntry = useRef<string>();
  const retryRecheckTimeoutMs = useRef<number | undefined>(undefined);

  useEffect(() => {
    if (!enabled) return;
    markLobbyVisit(scope);
    return () => markLobbyVisit(scope);
  }, [enabled, scope]);

  const query = useQuery({
    queryKey: key,
    queryFn: async ({ signal }) => {
      if (!visit) throw new Error('本次浏览未请求推荐');
      const { entry } = visit;
      // React/Next can re-subscribe while this route is leaving. Do not dispatch a successful
      // entry UUID twice; read the current authoritative value (possibly changed by a mutation).
      if (completedEntry.current === entry.request_id && lobbyViewerScope() === scope) {
        const current = client.getQueryData<LobbyRecommendationData>(key);
        if (current?.batch_id) return current;
      }
      const timeoutMs = retryRecheckTimeoutMs.current ?? ENTRY_RECOMMENDATION_TIMEOUT_MS;
      retryRecheckTimeoutMs.current = undefined;
      const result = await requestRecommendation(
        recheck && cachedAtEntry
          ? {
              ...entry,
              action: 'resume',
              expected_batch_id: cachedAtEntry.batch_id,
            }
          : entry,
        signal,
        timeoutMs
      );
      if (!signal.aborted && lobbyViewerScope() === scope) {
        if (recheck && cachedAtEntry && result.batch_id !== cachedAtEntry.batch_id) {
          const frame = checkedLobbyReadFrame(cachedAtEntry, result);
          lastReadFrames.set(scope, frame);
          setRechecked({ visit, frame });
        }
        rememberLobbyRecommendation(scope, result);
        rememberLobbyCards(client, result.head_cards ?? []);
        completedEntry.current = entry.request_id;
      }
      return result;
    },
    initialData: () =>
      returningFrame ? (readLobbyRecommendation(scope) ?? cachedAtEntry) : cachedAtEntry,
    enabled,
    staleTime: reuseCached && !recheck ? Infinity : 0,
    gcTime: 30 * 24 * 60 * 60_000,
    refetchOnMount: reuseCached && !recheck ? false : 'always',
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    retry: false,
  });

  const changes = useLobbyRecommendationChange(scope, key, () => {
    lastReadFrames.delete(scope);
    setRechecked(undefined);
  });

  // An expired saved batch on a new browse is not painted then abruptly shuffled.
  // On failure, even that old batch is preferable to losing the user's list.
  const awaitingNewBatch = isAwaitingNewBatch(
    enabled,
    reuseCached,
    query.isFetchedAfterMount || query.isError,
    cachedAtEntry,
    visit?.entry.action
  );
  const missingCovers = Boolean(
    recheck &&
    query.isError &&
    !query.isFetching &&
    cachedAtEntry?.head_cards?.some((c) => !c.avatar_url)
  );
  useRecheckCoverRecovery(missingCovers, retryRecheckTimeoutMs, query.refetch);

  const held = rechecked?.visit === visit ? (rechecked?.frame ?? returningFrame) : returningFrame;
  const frame =
    held && lastReadFrames.get(scope) === held && held.checkedAgainst === query.data?.batch_id
      ? held
      : undefined;
  return {
    data: frame?.batch ?? query.data,
    frame,
    settled: reuseCached || query.isFetchedAfterMount || query.isError,
    ready: !awaitingNewBatch,
    isFetching: query.isFetching,
    failed: query.isError,
    pending: changes.pending,
    changeFailed: changes.changeFailed,
    refresh: changes.refresh,
    undo: changes.undo,
    scope,
  };
}

// 返回时锚点之后再备的卡数：两列约 4 行再留余量，其余随滚动补齐。
export const LOBBY_RESTORE_TAIL_COUNT = 12;

interface LobbyFeedInput {
  view: LobbyView;
  restore: LobbyReturnSnapshot | null;
  manualChange: boolean;
  /** 希望备好多少张；0 = 只要首屏，翻到哪再往后取 */
  need: number;
}

/** 返回时要还原的那张卡（没了就用它旁边的）排在第几 */
function anchorIndex(order: readonly string[] | undefined, restore: LobbyReturnSnapshot | null) {
  if (!order || !restore) return -1;
  for (const id of [restore.anchorCharacterId, ...restore.neighborCharacterIds]) {
    const index = order.indexOf(id);
    if (index >= 0) return index;
  }
  return -1;
}

/** The first complete head wins this visit. A late personal batch is cached for the next visit. */
export function useLobbyDiscoveryFeed({ view, restore, manualChange, need }: LobbyFeedInput) {
  const recommended = isPersonalLobbyView(view);
  const restoringPublic =
    recommended &&
    !manualChange &&
    restore?.sort === 'recommended' &&
    !restore.query &&
    !restore.recommendationBatchId;
  const recommendation = useLobbyRecommendation({
    enabled: recommended && !restoringPublic,
    restoreBatchId: restore?.recommendationBatchId,
  });
  const batch =
    recommendation.ready && recommendation.data?.enabled ? recommendation.data : undefined;
  const privateBatch = batch && hasHeadCards(batch) && !restoringPublic ? batch : undefined;
  const publicView = useLobbyPublicView({
    active: recommended && !manualChange,
    restore: restoringPublic ? restore : undefined,
    privateHeadReady: !!batch && hasHeadCards(batch),
    settled: recommendation.settled,
  });

  // 个人批次自带完整顺序；公共首屏只有 12 张，往下翻时才需要公共目录接上。
  const usesDirectory = !recommended || (!!publicView.ids && need > publicView.ids.length);
  const directory = useLobbyDirectoryQuery(view, usesDirectory);
  const listed = usesDirectory ? directory.data?.order : undefined;
  const frame = recommendation.frame;
  const order = useMemo(() => {
    if (!recommended) return listed;
    if (publicView.ids) {
      if (!listed) return publicView.ids;
      const available = new Set(listed);
      return [...new Set([...publicView.ids, ...listed])].filter((id) => available.has(id));
    }
    return privateBatch && (frame?.order ?? privateBatch.character_ids);
  }, [recommended, listed, publicView.ids, privateBatch, frame]);
  const heads = recommended
    ? (publicView.view?.characters ?? frame?.cards ?? privateBatch?.head_cards)
    : directory.data?.characters;

  const anchor = useMemo(
    () =>
      manualChange || restore?.query.trim() !== (view.q ?? '') ? -1 : anchorIndex(order, restore),
    [manualChange, order, restore, view.q]
  );
  const cards = useLobbyCards(
    order,
    heads,
    Math.max(
      need,
      anchor < 0 ? 0 : anchor + 1 + LOBBY_RESTORE_TAIL_COUNT,
      frame?.hasMissingCovers ? LOBBY_DIRECTORY_HEAD_SIZE : 0
    )
  );
  const waiting = cards.hasTail && !cards.failed && cards.characters.length <= Math.max(anchor, 0);
  const data = useMemo(
    () => (order && !waiting ? { characters: cards.characters } : undefined),
    [order, waiting, cards.characters]
  );
  const directoryFailed = usesDirectory && directory.isError && !directory.data;
  const isError =
    !data && (publicView.isError || (!recommended && directoryFailed) || (!!order && cards.failed));
  return {
    recommendation,
    resetVisit: publicView.reset,
    data,
    publicView: publicView.view,
    publicCheckedAt: publicView.checkedAt,
    /** 后面还有没取回来的卡 */
    hasUnloadedTail: cards.hasTail || (!listed && publicView.mayHaveMore),
    /** 下一批已经在路上 */
    loadingTail:
      cards.loading || (usesDirectory && !directory.data && directory.fetchStatus !== 'idle'),
    tailFailed: !!data && (cards.failed || directoryFailed),
    retry: () => void (cards.failed ? cards.retry() : directory.refetch()),
    isError,
    isLoading: !data && !isError,
    isFetching: usesDirectory
      ? directory.isFetching
      : !publicView.view && recommendation.isFetching,
    /** 手里这份是以前存的，首图出来后要去核对一次 */
    needsRefresh:
      usesDirectory &&
      !!directory.data &&
      !directory.isFetching &&
      !directory.isFetchedAfterMount &&
      Date.now() - directory.dataUpdatedAt > 30_000,
    refresh: directory.refetch,
  };
}

export function useLobbyExposureMutation() {
  return useMutation({
    mutationFn: async ({ scope, ...body }: LobbyRecommendationExposures & { scope: string }) => {
      if (lobbyViewerScope() !== scope) return;
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 4000);
      try {
        await apiClient<LobbyRecommendationExposuresData>(
          '/api/characters/recommendation/exposures',
          {
            method: 'POST',
            body: JSON.stringify(body),
            signal: controller.signal,
            timeoutMs: 4000,
            queuePriority: 'background',
            keepalive: true,
          }
        );
      } finally {
        clearTimeout(timeout);
      }
    },
    retry: 1,
    retryDelay: 800,
  });
}
