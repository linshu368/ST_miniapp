'use client';

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';

import { useQueryClient } from '@tanstack/react-query';
import {
  getLobbyCategory,
  isLobbyBoard,
  LOBBY_BOARDS,
  LOBBY_CONTINUATION_CATEGORY,
  type LobbySort,
} from '@miniapp/shared';
import { classifyCoverUrlKind, type CoverUrlKind } from '@/lib/supabase-image';
import type { LobbyZone } from '@/lib/lobby-zone';
import { canPrefetchInBackground } from '@/lib/background-prefetch';
import { useFeature } from '@/lib/policy/use-feature';
import { cn } from '@/lib/utils';

import { useLobbyLatestBadgeQuery, useMarkLobbyLatestSeenMutation } from '@/lib/api/characters';
import { prefetchLobbyDirectory, type LobbyView } from '@/lib/api/lobby-directory';
import { LOBBY_RESTORE_TAIL_COUNT } from '@/lib/api/lobby-recommendations';
import { lobbyViewerScope } from '@/lib/lobby-recommendation-state';
import { markCriticalSettled, useEntryEnrichReady } from '@/lib/entry-phase';
import { chatEntryPath } from '@/lib/chat-entry';
import { useCharacterSocialsQuery } from '@/lib/api/character-social';
import { useConversationsQuery } from '@/lib/api/conversations';
import {
  readRoleplayDiscovery,
  rememberRoleplayDiscovery,
  rememberRoleplayScroll,
  restoreRoleplayScroll,
} from '@/lib/roleplay-navigation';
import {
  discardPendingAction,
  startPendingAction,
  trackInstantInteraction,
} from '@/lib/perf/action-tracker';
import { useFreshAfterFetch, usePageReady } from '@/lib/perf/page-ready';
import { markPageCriticalVisual } from '@/lib/perf/page-tracker';
import { useMobilePerformancePolicy } from '@/lib/mobile-performance';
import {
  clearLobbyReturnSnapshot,
  readLobbyReturnSnapshot,
  saveLobbyReturnSnapshot,
  type LobbyReturnSnapshot,
} from '@/lib/lobby-return';
import { readLobbyWishSeed } from '@/lib/lobby-wish-slots';

import { LobbyBackToTop, scrollLobbyToTop } from './lobby-back-to-top';
import { LobbyCategoryBar } from './lobby-category-bar';
import { LobbyGrid, LobbyGridSkeleton } from './lobby-grid';
import { useLobbySearch } from '@/components/continuations/use-lobby-search';
import {
  LobbyBatchNotice,
  LobbyFilteredEmpty,
  LobbySearchBar,
  LobbySortTabs,
  type LobbyBatchNoticeState,
} from './lobby-header-controls';
import { experiencedCharacterIds, findLobbyCardElement, neighborIds } from './lobby-gallery-utils';
import { LobbyWorldList, LobbyWorldListSkeleton } from './lobby-world-list';
import { LobbyCreateButton, LobbyZoneTabs } from './lobby-zone-tabs';
import { useLobbyExposures } from './use-lobby-exposures';
import { useLobbyListFeed } from './use-lobby-list-feed';
import { useLobbyRenderLimit } from './use-lobby-render-limit';
import { useLobbyRestore } from './use-lobby-restore';
import { useLobbySentinel } from './use-lobby-sentinel';
import { useLobbyZone } from './use-lobby-zone';
import { RoleplayHeader } from '@/components/roleplay/roleplay-header';

const CharacterDetailSheet = dynamic(
  () =>
    import('./character-detail-sheet').then((module) => ({
      default: module.CharacterDetailSheet,
    })),
  { ssr: false }
);

const CACHE_REVALIDATE_FALLBACK_MS = {
  android: 3000,
  ios: 2500,
  other: 1500,
} as const;

function markLobbyVisual(
  outcome: 'loaded' | 'error' | 'absent' | 'timeout',
  fromCache: boolean,
  coverKind: CoverUrlKind
) {
  const cache = fromCache ? 'cache' : 'fetch';
  markPageCriticalVisual('/characters', outcome, undefined, cache, coverKind);
}

export function CharacterGallery() {
  return <CharacterGalleryView key={lobbyViewerScope()} />;
}

function CharacterGalleryView() {
  const router = useRouter();
  const performancePolicy = useMobilePerformancePolicy();
  const listBudget = performancePolicy.characters;
  const [savedDiscovery] = useState(() => readRoleplayDiscovery());
  // P0=列表；enrich=收藏/会话史/角标。列表有缓存或首包结算后 markCriticalSettled。
  const enrichReady = useEntryEnrichReady();
  const [criticalVisualSettled, setCriticalVisualSettled] = useState(false);
  // entry-phase 是应用启动级状态，SPA 导航后通常已经放行；再加当前路由首图门槛，
  // 避免会话史、社交计数和角标在角色卡图片之前抢连接与主线程。
  const routeEnrichReady = enrichReady && criticalVisualSettled;
  const history = useConversationsQuery(undefined, routeEnrichReady);
  // message_count 不计虚拟开场白；只标记已确认的用户对话，未命中不代表从未聊过。
  const experiencedIds = useMemo(
    () => experiencedCharacterIds(history.data?.sessions ?? []),
    [history.data?.sessions]
  );
  const [restoreSnapshot, setRestoreSnapshot] = useState<LobbyReturnSnapshot | null>(() =>
    readLobbyReturnSnapshot()
  );
  const [isRestoring, setIsRestoring] = useState(() => restoreSnapshot !== null);
  const [sort, setSort] = useState<LobbySort>(restoreSnapshot?.sort ?? savedDiscovery.sort);
  const [query, setQuery] = useState(restoreSnapshot?.query ?? savedDiscovery.query);
  const zones = useLobbyZone();
  const inWorld = zones.zone === 'world';
  const [category, setCategory] = useState<string | null>(
    inWorld ? null : (restoreSnapshot?.category ?? savedDiscovery.category ?? null)
  );
  const hasQuery = Boolean(query.trim());
  const hasCategory = !hasQuery && category !== null;
  const continuationsEnabled = useFeature('chat.continuation_share').enabled;
  const inContinuations =
    hasCategory && continuationsEnabled && category === LOBBY_CONTINUATION_CATEGORY.id;
  const isUnfilteredRecommended = !inWorld && sort === 'recommended' && !hasQuery && !hasCategory;
  const [manualBatchChanged, setManualBatchChanged] = useState(false);
  const search = useLobbySearch(query);
  const view = useMemo<LobbyView>(
    () =>
      search.q
        ? { sort, q: search.q, zone: search.zone }
        : {
            sort,
            zone: zones.zone,
            category: inContinuations ? undefined : (category ?? undefined),
          },
    [sort, search.q, search.zone, zones.zone, inContinuations, category]
  );
  // 首帧只挂这么多张卡，其余滚动到接近底部时再分批补齐：每张卡带图片和点赞订阅，
  // 一次挂几十张会让底部 tab 切回大厅时主线程被占满、转场掉帧。
  const {
    limit: renderLimit,
    need,
    grow: growRenderLimit,
    listLimit,
    setListLimit: setRenderLimit,
  } = useLobbyRenderLimit(listBudget.initialRenderCount, view);
  const {
    recommendation,
    resetVisit,
    data,
    isLoading,
    isError,
    isFetching,
    needsRefresh,
    refresh,
    retry,
    publicView,
    publicCheckedAt,
    hasUnloadedTail,
    loadingTail,
    tailFailed,
  } = useLobbyListFeed({
    continuations: inContinuations,
    view,
    restore: restoreSnapshot,
    manualChange: manualBatchChanged,
    need,
  });
  useEffect(() => {
    if (data !== undefined || isError) markCriticalSettled();
  }, [data, isError]);
  useEffect(() => {
    if (needsRefresh && criticalVisualSettled && !isRestoring) void refresh();
  }, [needsRefresh, criticalVisualSettled, isRestoring, refresh]);
  // 看着一个榜的人多半会接着点另外两个：首图出来后先备好它们的首屏，切过去就不用等。
  const client = useQueryClient();
  const onPlainBoard = isLobbyBoard(sort) && !hasQuery && !hasCategory;
  useEffect(() => {
    if (!onPlainBoard || !criticalVisualSettled || !canPrefetchInBackground()) return;
    for (const board of LOBBY_BOARDS)
      if (board !== sort)
        void prefetchLobbyDirectory(client, { sort: board, zone: zones.zone }, 'background');
  }, [onPlainBoard, criticalVisualSettled, client, sort, zones.zone]);
  useEffect(() => {
    setCriticalVisualSettled(false);
  }, [sort, inWorld]);
  const criticalCoverKindRef = useRef<CoverUrlKind>('none');
  useEffect(() => {
    if (data === undefined || criticalVisualSettled) return;
    // 图片始终不结算时也要放行非关键数据；移动端兜底避开前 2 秒关键窗口并将超时纳入视觉终态。
    const timer = window.setTimeout(() => {
      setCriticalVisualSettled(true);
      markLobbyVisual('timeout', isFetching || isRestoring, criticalCoverKindRef.current);
    }, CACHE_REVALIDATE_FALLBACK_MS[performancePolicy.platform]);
    return () => window.clearTimeout(timer);
  }, [criticalVisualSettled, data, isFetching, isRestoring, performancePolicy.platform]);
  // 大厅有本地缓存秒开：content 记用户看到列表的时刻，fresh 记最新列表到达的时刻，两者分开才看得出后端慢。
  const lobbyFresh = useFreshAfterFetch(isFetching, data !== undefined, isError);
  usePageReady(
    '/characters',
    data !== undefined && !isError && !isLoading,
    lobbyFresh,
    isError,
    data !== undefined && (isFetching || isRestoring) ? 'cache' : lobbyFresh ? 'fetch' : 'unknown'
  );
  const generalScrollRestored = useRef(false);
  useEffect(() => {
    rememberRoleplayDiscovery({ sort, query, category, favoritesOnly: false });
  }, [sort, query, category]);
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [wishSeed] = useState(readLobbyWishSeed);
  const [detailLoaded, setDetailLoaded] = useState(false);
  const [enteringId, setEnteringId] = useState<string | null>(null);
  const enteringRef = useRef(false);
  const mountedRef = useRef(true);
  const changingBatchRef = useRef(false);
  const [batchNotice, setBatchNotice] = useState<LobbyBatchNoticeState | null>(null);
  const noticeTimer = useRef<ReturnType<typeof setTimeout>>();
  const previousView = useRef<{
    public: boolean;
    scrollY: number;
    renderLimit: number;
  }>();
  const batchScroll = useRef<number | null>(null);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      clearTimeout(noticeTimer.current);
    };
  }, []);

  const latestBadge = useLobbyLatestBadgeQuery({ enabled: routeEnrichReady });
  const { mutate: markLatestSeen } = useMarkLobbyLatestSeenMutation();
  const markedLatestRef = useRef(false);
  // 点「最新」当场收起，不等标记已看的请求回来；点推荐、搜索、卡片都不影响。
  const showLatestBadge = !inWorld && sort !== 'latest' && latestBadge.data?.has_new === true;

  // 进过「最新」就推进水位线，列表为空也算看过；每次挂载只写一次。
  useEffect(() => {
    if (inWorld || sort !== 'latest' || markedLatestRef.current) return;
    markedLatestRef.current = true;
    markLatestSeen();
  }, [inWorld, sort, markLatestSeen]);

  // 用户阅读角色详情时同步预取动态路由，减少点击进入后偶发等待路由资源的时间。
  useEffect(() => {
    if (previewId) router.prefetch(chatEntryPath(previewId));
  }, [previewId, router]);

  const characters = useMemo(() => data?.characters ?? [], [data?.characters]);

  // 弹层用列表里已有的摘要即时打开，详情接口只补开场白。
  const previewSummary = useMemo(
    () => (previewId ? characters.find((c) => c.id === previewId) : undefined),
    [characters, previewId]
  );

  // 引用必须稳定，LobbyPosterCard 的 memo 才有意义：打开弹层不再重渲染整页卡片。
  const handleSelectCharacter = useCallback(
    (id: string) => {
      if (enteringId) return;
      trackInstantInteraction('lobby_open_detail', '/characters');
      setDetailLoaded(true);
      setPreviewId(id);
    },
    [enteringId]
  );

  useEffect(() => {
    if (!restoreSnapshot) return;
    // 快照读入组件 state 后即可清掉共享存储；后续恢复只依赖本次挂载持有的副本，
    // 避免弱网等待期间旧快照被其他入口误复用。
    clearLobbyReturnSnapshot();
  }, [restoreSnapshot]);

  useLayoutEffect(() => {
    if (generalScrollRestored.current || restoreSnapshot || !data || isLoading) return;
    generalScrollRestored.current = true;
    restoreRoleplayScroll('/characters');
  }, [data, isLoading, restoreSnapshot]);

  // 从详情返回靠锚点卡片还原滚动位置：锚点及其之前的卡必须已挂载，之后只需再多挂约一屏。
  // 不能整表一次挂全：整页在 invisible 状态下同步挂几十上百张卡，返回时就是“闪一下再卡一下”。
  // 该值只依赖挂载时持有的快照，恢复结束后不会回落，避免已显示的卡被卸载。
  const restoreFloor = useMemo(() => {
    if (!restoreSnapshot || manualBatchChanged || restoreSnapshot.query.trim() !== search.q)
      return 0;
    const candidateIds = [
      restoreSnapshot.anchorCharacterId,
      ...restoreSnapshot.neighborCharacterIds,
    ];
    for (const id of candidateIds) {
      const index = characters.findIndex((c) => c.id === id);
      if (index >= 0) return index + LOBBY_RESTORE_TAIL_COUNT;
    }
    // 锚点和邻居都不在当前列表里（数据已变）：走 scrollY 兜底，手里有多少就先画多少。
    return characters.length;
  }, [characters, manualBatchChanged, restoreSnapshot, search.q]);
  const effectiveLimit = Math.max(renderLimit, restoreFloor);
  const reachedEnd = !hasUnloadedTail && effectiveLimit >= characters.length;
  // 搜索时续章混在角色卡后面，等卡都出完再接上，免得后到的卡把它们往下顶。
  const visibleCharacters = useMemo(() => {
    if (search.continuationsOnly) return search.continuations;
    const shown = characters.slice(0, effectiveLimit);
    return reachedEnd && search.continuations.length ? [...shown, ...search.continuations] : shown;
  }, [characters, effectiveLimit, reachedEnd, search.continuations, search.continuationsOnly]);
  const criticalCharacterId = visibleCharacters[0]?.id;
  criticalCoverKindRef.current = classifyCoverUrlKind(visibleCharacters[0]?.avatar_url);

  useLobbyExposures({
    enabled:
      isUnfilteredRecommended &&
      !publicView &&
      recommendation.ready &&
      recommendation.settled &&
      recommendation.data?.enabled === true &&
      !isRestoring &&
      !previewId &&
      !enteringId,
    scope: recommendation.scope,
    batchId: recommendation.data?.batch_id,
    characterIds: visibleCharacters.map((character) => character.id),
  });

  useLayoutEffect(() => {
    if (batchScroll.current === null) return;
    window.scrollTo({ top: batchScroll.current, behavior: 'auto' });
    batchScroll.current = null;
  }, [recommendation.data?.batch_id]);

  const changeBatch = async (action: 'refresh' | 'undo' = 'refresh', undoId?: string) => {
    if (recommendation.pending || changingBatchRef.current) return;
    changingBatchRef.current = true;
    const scopeAtStart = recommendation.scope;
    clearTimeout(noticeTimer.current);
    const before = recommendation.data;
    const view = {
      public: !!publicView,
      scrollY: window.scrollY,
      renderLimit: effectiveLimit,
    };
    if (action === 'undo' && previousView.current?.public && undoId === 'public-view') {
      const previous = previousView.current;
      previousView.current = undefined;
      changingBatchRef.current = false;
      setManualBatchChanged(false);
      setRenderLimit(previous.renderLimit);
      window.requestAnimationFrame(() =>
        window.scrollTo({ top: previous.scrollY, behavior: 'auto' })
      );
      setBatchNotice({ message: '已回到上一批' });
      noticeTimer.current = setTimeout(() => setBatchNotice(null), 8000);
      return;
    }
    const result =
      action === 'undo' && undoId
        ? await recommendation.undo(undoId)
        : await recommendation.refresh();
    changingBatchRef.current = false;
    if (!mountedRef.current || lobbyViewerScope() !== scopeAtStart) return;
    if (!result) {
      setBatchNotice({
        message: action === 'undo' ? '暂时没能撤回，再试一下' : '没换成功，原来的还在',
        retry: action,
        undoId,
      });
      return;
    }
    // A successful response can contain the current batch when the undo window
    // expired or another window moved on. Only the requested ID proves restoration.
    if (action === 'undo' && (!result.enabled || result.batch_id !== undoId)) {
      previousView.current = undefined;
      batchScroll.current = null;
      setBatchNotice({ message: '推荐已更新，暂时不能撤回' });
      noticeTimer.current = setTimeout(() => setBatchNotice(null), 8000);
      return;
    }
    clearLobbyReturnSnapshot();
    setManualBatchChanged(true);
    if (action === 'undo') {
      const previous = previousView.current;
      batchScroll.current = previous?.scrollY ?? 0;
      setRenderLimit(previous?.renderLimit ?? listBudget.initialRenderCount);
      previousView.current = undefined;
      setBatchNotice({ message: '已回到上一批' });
    } else {
      previousView.current = view;
      batchScroll.current = 0;
      setRenderLimit(listBudget.initialRenderCount);
      setBatchNotice({
        message: result.batch_id !== before?.batch_id ? '已换一批' : '推荐已更新',
        undoId: view.public
          ? 'public-view'
          : result.previous_batch_id === before?.batch_id
            ? (result.previous_batch_id ?? undefined)
            : undefined,
      });
    }
    // The response may already have committed before the event continuation runs.
    window.requestAnimationFrame(() => {
      if (!mountedRef.current || batchScroll.current === null) return;
      window.scrollTo({ top: batchScroll.current, behavior: 'auto' });
      batchScroll.current = null;
    });
    noticeTimer.current = setTimeout(() => setBatchNotice(null), 8000);
  };

  useCharacterSocialsQuery(
    visibleCharacters.map((character) => character.id),
    routeEnrichReady
  );

  // 下一批在路上时只往下多数一次，用占位格告诉用户还有；没人在取就继续往下数，数到了才会去取。
  const canLoadTail = hasUnloadedTail && !tailFailed && !search.continuationsOnly;
  const missingCount = effectiveLimit - characters.length;
  const hasMoreToRender =
    (missingCount < 0 && !search.continuationsOnly) ||
    (canLoadTail && (missingCount === 0 || !loadingTail));
  const pendingCount = canLoadTail
    ? Math.min(Math.max(missingCount, 0), listBudget.renderBatchSize)
    : 0;
  const loadMoreRef = useLobbySentinel(
    hasMoreToRender,
    listBudget.renderMoreRootMargin,
    useCallback(
      () => growRenderLimit(effectiveLimit + listBudget.renderBatchSize),
      [growRenderLimit, effectiveLimit, listBudget.renderBatchSize]
    )
  );

  const cancelRestore = useLobbyRestore({
    restoreSnapshot,
    isRestoring,
    setIsRestoring,
    characters,
    isLoading,
    isError,
    manualBatchChanged,
  });

  const captureReturnSnapshot = useCallback(
    (characterId: string) => {
      if (typeof window === 'undefined') return;
      const loadedCharacterIds = characters.map((character) => character.id);
      const element = findLobbyCardElement(characterId);
      const rect = element?.getBoundingClientRect();
      saveLobbyReturnSnapshot({
        sort,
        query,
        category,
        favoritesOnly: false,
        anchorCharacterId: characterId,
        neighborCharacterIds: neighborIds(loadedCharacterIds, characterId),
        loadedCharacterIds,
        anchorViewportTop: rect?.top ?? 0,
        scrollY: window.scrollY,
        viewportWidth: window.innerWidth,
        publicHead:
          isUnfilteredRecommended && publicView
            ? {
                cards: characters.slice(0, 12),
                checkedAt: publicCheckedAt,
                hasTail: hasUnloadedTail || characters.length > 12,
              }
            : undefined,
        recommendationBatchId:
          isUnfilteredRecommended && !publicView ? recommendation.data?.batch_id : null,
      });
    },
    [
      characters,
      query,
      category,
      isUnfilteredRecommended,
      recommendation.data?.batch_id,
      sort,
      publicView,
      publicCheckedAt,
      hasUnloadedTail,
    ]
  );

  const handleImageSettled = useCallback(
    (characterId: string, outcome: 'loaded' | 'error') => {
      if (characterId !== criticalCharacterId) return;
      setCriticalVisualSettled(true);
      markLobbyVisual(
        outcome,
        data !== undefined && (isFetching || isRestoring),
        criticalCoverKindRef.current
      );
    },
    [criticalCharacterId, data, isFetching, isRestoring]
  );

  useEffect(() => {
    const first = visibleCharacters[0];
    if (data === undefined || isError || (first && first.avatar_url)) return;
    setCriticalVisualSettled(true);
    markLobbyVisual('absent', isFetching || isRestoring, 'none');
  }, [data, isError, isFetching, isRestoring, visibleCharacters]);

  const hiddenWhileRestoring = isRestoring ? 'invisible' : undefined;

  const searchBar = (
    <LobbySearchBar
      className={hiddenWhileRestoring}
      query={query}
      onQueryChange={(value) => {
        cancelRestore();
        setQuery(value);
      }}
    />
  );

  const sortTabs = (
    <LobbySortTabs
      className={hiddenWhileRestoring}
      sort={sort}
      showLatestBadge={showLatestBadge}
      onPrepare={(value) => void prefetchLobbyDirectory(client, { ...view, sort: value })}
      onSelect={(value) => {
        trackInstantInteraction('lobby_filter_change', '/characters');
        cancelRestore();
        setRestoreSnapshot(null);
        resetVisit();
        setManualBatchChanged(false);
        setRenderLimit(listBudget.initialRenderCount);
        setBatchNotice(null);
        previousView.current = undefined;
        setSort(value);
      }}
      batch={
        isUnfilteredRecommended && (recommendation.data?.enabled || publicView)
          ? {
              pending: recommendation.pending,
              disabled: recommendation.pending || (!publicView && !recommendation.ready),
              onClick: () => void changeBatch(),
            }
          : null
      }
    />
  );

  const handleCategoryChange = useCallback(
    (nextCategory: string | null) => {
      trackInstantInteraction('lobby_filter_change', '/characters');
      cancelRestore();
      setRestoreSnapshot(null);
      setRenderLimit(listBudget.initialRenderCount);
      setBatchNotice(null);
      setCategory(nextCategory);
    },
    [cancelRestore, listBudget.initialRenderCount, setRenderLimit]
  );

  const handleZoneChange = (next: LobbyZone) => {
    if (next === zones.zone && !hasQuery) return scrollLobbyToTop();
    trackInstantInteraction('lobby_filter_change', '/characters');
    cancelRestore();
    setRestoreSnapshot(null);
    setBatchNotice(null);
    setQuery('');
    if (next === zones.zone) return;
    const entered = zones.enter(next, {
      sort,
      category,
      manualBatchChanged,
      renderLimit: search.q ? listLimit : effectiveLimit,
      scrollY: hasQuery ? 0 : window.scrollY,
    });
    setSort(entered?.sort ?? 'recommended');
    setCategory(entered?.category ?? null);
    setManualBatchChanged(entered?.manualBatchChanged ?? false);
    setRenderLimit(entered?.renderLimit ?? listBudget.initialRenderCount);
  };

  const listHeader = (
    <>
      <RoleplayHeader
        active="discover"
        recommended={isUnfilteredRecommended}
        title={
          <LobbyZoneTabs
            zone={zones.zone}
            showWorldNew={zones.showWorldNew}
            onSelect={handleZoneChange}
          />
        }
        create={<LobbyCreateButton zone={zones.zone} />}
      >
        {searchBar}
      </RoleplayHeader>
      {sortTabs}
      {hasQuery ? (
        search.filterBar
      ) : inWorld ? null : (
        <LobbyCategoryBar
          className={hiddenWhileRestoring}
          category={category}
          onChange={handleCategoryChange}
        />
      )}
      {batchNotice && isUnfilteredRecommended ? (
        <LobbyBatchNotice
          notice={batchNotice}
          pending={recommendation.pending}
          onAction={(action, undoId) => void changeBatch(action, undoId)}
        />
      ) : null}
    </>
  );

  if (isLoading && !search.continuationsOnly) {
    return (
      <>
        {listHeader}
        {inWorld && !search.q ? (
          <LobbyWorldListSkeleton className={hiddenWhileRestoring} />
        ) : (
          <LobbyGridSkeleton className={hiddenWhileRestoring} />
        )}
      </>
    );
  }

  if (isError && !data && !search.continuationsOnly) {
    return (
      <>
        {listHeader}
        <p
          className={cn(
            'mx-auto max-w-screen-xl px-4 py-8 text-center text-[13px] text-muted-foreground sm:px-6 lg:px-8',
            hiddenWhileRestoring
          )}
        >
          {inContinuations ? '续章' : '角色'}没加载出来，稍后再来
        </p>
      </>
    );
  }

  if (characters.length === 0 && !hasQuery && (!hasCategory || inContinuations)) {
    return (
      <>
        {listHeader}
        <p
          className={cn(
            'mx-auto max-w-screen-xl px-4 py-8 text-center text-[13px] text-muted-foreground sm:px-6 lg:px-8',
            hiddenWhileRestoring
          )}
        >
          {inContinuations ? '还没有人分享续章' : inWorld ? '还没有大世界' : '还没有角色'}
        </p>
      </>
    );
  }

  const listProps = {
    className: hiddenWhileRestoring,
    characters: visibleCharacters,
    experiencedIds,
    pendingCount,
    eagerImageCount: listBudget.eagerImageCount,
    highPriorityImageCount: listBudget.highPriorityImageCount,
    onImageSettled: handleImageSettled,
    onSelect: handleSelectCharacter,
  };

  return (
    <>
      {listHeader}
      {visibleCharacters.length === 0 && pendingCount === 0 ? (
        <LobbyFilteredEmpty
          className={hiddenWhileRestoring}
          query={query}
          categoryLabel={getLobbyCategory(category)?.label ?? null}
          onClearCategory={() => handleCategoryChange(null)}
        />
      ) : inWorld && !search.q ? (
        <LobbyWorldList {...listProps} />
      ) : (
        <LobbyGrid {...listProps} wishSeed={wishSeed} sort={sort} />
      )}
      {/* 渲染哨兵放在网格外：恢复滚动期间网格带 invisible，哨兵不受影响。 */}
      {hasMoreToRender ? (
        <div ref={loadMoreRef} aria-hidden="true" className="h-px w-full" />
      ) : null}
      {tailFailed ? (
        <button
          type="button"
          onClick={retry}
          className="mx-auto block min-h-11 px-3 text-sm text-muted-foreground"
        >
          更多角色暂时没加载出来，点此重试
        </button>
      ) : null}
      <LobbyBackToTop hidden={isRestoring || previewId !== null} />
      {detailLoaded ? (
        <CharacterDetailSheet
          characterId={previewId}
          summary={previewSummary}
          entering={enteringId !== null}
          onClose={() => {
            if (enteringId) {
              enteringRef.current = false;
              setEnteringId(null);
              setPreviewId(null);
              clearLobbyReturnSnapshot();
              // 用户主动取消进入，不是卡住；不清掉的话 2.5 秒后看门狗会补发一条假的 action_stall。
              discardPendingAction('select_character');
              // 当前本来就在大厅，直接 replace('/characters') 可能被 Next.js 当成同路由而忽略。
              // 唯一查询参数会启动一笔新的 SPA 导航，并让 App Router 放弃在途角色导航，
              // 同时保留 query cache 与 Telegram SDK。
              router.replace(`/characters?entry_cancelled=${Date.now()}`);
              return;
            }
            setPreviewId(null);
          }}
          onEnter={(id, sessionId) => {
            if (enteringRef.current) return;
            enteringRef.current = true;
            captureReturnSnapshot(id);
            setEnteringId(id);
            startPendingAction('select_character');
            rememberRoleplayScroll('/characters');
            router.push(chatEntryPath(id, { sessionId, source: 'discover' }));
          }}
        />
      ) : null}
    </>
  );
}
