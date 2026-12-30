'use client';

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';

import type { LobbySort } from '@miniapp/shared';

import {
  getLobbyCategory,
  LOBBY_CONTINUATION_CATEGORY,
  matchesLobbyCategory,
} from '@/lib/lobby-categories';
import { classifyCoverUrlKind, type CoverUrlKind } from '@/lib/supabase-image';
import { isWorldCard, type LobbyZone } from '@/lib/lobby-zone';
import { useFeature } from '@/lib/policy/use-feature';
import { cn } from '@/lib/utils';

import { useLobbyLatestBadgeQuery, useMarkLobbyLatestSeenMutation } from '@/lib/api/characters';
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
import { useLobbySearchMix } from '@/components/continuations/use-lobby-search-mix';
import {
  LobbyBatchNotice,
  LobbyFilteredEmpty,
  LobbySearchBar,
  LobbySortTabs,
  type LobbyBatchNoticeState,
} from './lobby-header-controls';
import {
  experiencedCharacterIds,
  findLobbyCardElement,
  neighborIds,
  scoreMatch,
} from './lobby-gallery-utils';
import { LobbyWorldList, LobbyWorldListSkeleton } from './lobby-world-list';
import { LobbyCreateButton, LobbyZoneTabs } from './lobby-zone-tabs';
import { useLobbyExposures } from './use-lobby-exposures';
import { useLobbyListFeed } from './use-lobby-list-feed';
import { useLobbyRestore } from './use-lobby-restore';
import { useLobbyZone } from './use-lobby-zone';
import { RoleplayHeader } from '@/components/roleplay/roleplay-header';

const CharacterDetailSheet = dynamic(
  () =>
    import('./character-detail-sheet').then((module) => ({
      default: module.CharacterDetailSheet,
    })),
  { ssr: false }
);

// 首帧只挂这么多张卡，其余滚动到接近底部时再分批补齐：每张卡带图片和点赞订阅，
// 一次挂几十张会让底部 tab 切回大厅时主线程被占满、转场掉帧。
// 返回大厅时锚点之后额外挂的卡数：两列约 4 行再留余量，其余随滚动补齐。
const RESTORE_TAIL_COUNT = 12;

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
  const [tailRequested, setTailRequested] = useState(false);
  const {
    recommendation,
    resetVisit,
    data,
    isLoading,
    isError,
    isFetching,
    isFetchedAfterMount,
    refetch,
    usesDirectory,
    publicView,
    publicCheckedAt,
    hasUnloadedTail,
    tailFailed,
  } = useLobbyListFeed({
    continuations: inContinuations,
    sort,
    search: hasQuery || (hasCategory && !inContinuations),
    worldOnly: inWorld && !hasQuery,
    restore: restoreSnapshot,
    manualChange: manualBatchChanged,
    tailRequested,
  });
  useEffect(() => {
    if (data !== undefined || isError) markCriticalSettled();
  }, [data, isError]);
  useEffect(() => {
    if (
      usesDirectory &&
      criticalVisualSettled &&
      data !== undefined &&
      !isRestoring &&
      !isFetching &&
      !isFetchedAfterMount
    )
      void refetch();
  }, [
    usesDirectory,
    criticalVisualSettled,
    data,
    isFetchedAfterMount,
    isFetching,
    isRestoring,
    refetch,
  ]);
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
    tail: boolean;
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

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (q) {
      return characters
        .map((c) => ({ c, s: scoreMatch(c, q) }))
        .filter(({ s }) => s > 0)
        .sort((a, b) => b.s - a.s)
        .map(({ c }) => c);
    }
    if (inContinuations) return characters;
    return characters.filter(
      (c) => isWorldCard(c) === inWorld && matchesLobbyCategory(c.personality_tags, category)
    );
  }, [characters, query, category, inContinuations, inWorld]);

  useLayoutEffect(() => {
    if (generalScrollRestored.current || restoreSnapshot || !data || isLoading) return;
    generalScrollRestored.current = true;
    restoreRoleplayScroll('/characters');
  }, [data, isLoading, restoreSnapshot]);

  const [renderLimit, setRenderLimit] = useState(listBudget.initialRenderCount);
  // 从详情返回靠锚点卡片还原滚动位置：锚点及其之前的卡必须已挂载，之后只需再多挂约一屏。
  // 不能整表一次挂全：整页在 invisible 状态下同步挂几十上百张卡，返回时就是“闪一下再卡一下”。
  // 该值只依赖挂载时持有的快照，恢复结束后不会回落，避免已显示的卡被卸载。
  const restoreFloor = useMemo(() => {
    if (!restoreSnapshot || manualBatchChanged) return 0;
    const candidateIds = [
      restoreSnapshot.anchorCharacterId,
      ...restoreSnapshot.neighborCharacterIds,
    ];
    for (const id of candidateIds) {
      const index = filtered.findIndex((c) => c.id === id);
      if (index >= 0) return index + RESTORE_TAIL_COUNT;
    }
    // 锚点和邻居都不在当前列表里（数据已变）：走 scrollY 兜底，需要足够高度，只能全量。
    return filtered.length > 0 ? Number.POSITIVE_INFINITY : 0;
  }, [filtered, manualBatchChanged, restoreSnapshot]);
  const effectiveLimit = Math.max(renderLimit, restoreFloor);
  // 搜索时结果通常很少且用户在等结果，直接全量，不让命中的卡被分批延迟；续章混在角色卡后面。
  const renderAll = query.trim() !== '';
  const search = useLobbySearchMix(filtered, query);
  const visibleCharacters = useMemo(
    () => (renderAll ? search.items : filtered.slice(0, effectiveLimit)),
    [filtered, renderAll, effectiveLimit, search.items]
  );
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
      tail: tailRequested,
      scrollY: window.scrollY,
      renderLimit: effectiveLimit,
    };
    if (action === 'undo' && previousView.current?.public && undoId === 'public-view') {
      const previous = previousView.current;
      previousView.current = undefined;
      changingBatchRef.current = false;
      setManualBatchChanged(false);
      setTailRequested(previous.tail);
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
      setTailRequested(previous?.tail ?? false);
      setRenderLimit(previous?.renderLimit ?? listBudget.initialRenderCount);
      previousView.current = undefined;
      setBatchNotice({ message: '已回到上一批' });
    } else {
      previousView.current = view;
      setTailRequested(false);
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

  // 按滚动位置补齐，而不是在空闲帧定时补：定时补会在路由 transition 渲染让出主线程的间隙里
  // 触发默认优先级的 setState，同步挂一批卡并打断导航，表现为底部 tab 高亮已变但页面不跳转。
  // 哨兵只在用户接近列表底部时才触发；每批挂完 effectiveLimit 变化会重建观察器，
  // 哨兵仍在范围内就继续补，直到它被推到范围之外。
  const loadMoreRef = useRef<HTMLDivElement>(null);
  const hasMoreToRender = !renderAll && (effectiveLimit < filtered.length || hasUnloadedTail);
  useEffect(() => {
    const node = loadMoreRef.current;
    if (!hasMoreToRender || !node) return;
    const grow = () => {
      if (hasUnloadedTail && effectiveLimit >= filtered.length) setTailRequested(true);
      setRenderLimit((limit) => Math.max(limit, restoreFloor) + listBudget.renderBatchSize);
    };
    if (typeof IntersectionObserver === 'undefined') {
      // Even an older WebView waits for scroll demand before downloading the tail.
      const onScroll = () => {
        if (node.getBoundingClientRect().top <= window.innerHeight + 250) grow();
      };
      window.addEventListener('scroll', onScroll, { passive: true });
      return () => window.removeEventListener('scroll', onScroll);
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) grow();
      },
      { rootMargin: listBudget.renderMoreRootMargin }
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [hasMoreToRender, hasUnloadedTail, effectiveLimit, filtered.length, listBudget, restoreFloor]);

  const cancelRestore = useLobbyRestore({
    restoreSnapshot,
    isRestoring,
    setIsRestoring,
    filtered,
    isLoading,
    isError,
    manualBatchChanged,
  });

  const captureReturnSnapshot = useCallback(
    (characterId: string) => {
      if (typeof window === 'undefined') return;
      const loadedCharacterIds = filtered.map((character) => character.id);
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
      filtered,
      query,
      category,
      isUnfilteredRecommended,
      recommendation.data?.batch_id,
      sort,
      publicView,
      publicCheckedAt,
      characters,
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
      onSelect={(value) => {
        trackInstantInteraction('lobby_filter_change', '/characters');
        cancelRestore();
        setRestoreSnapshot(null);
        resetVisit();
        setTailRequested(false);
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
    [cancelRestore, listBudget.initialRenderCount]
  );

  const handleZoneChange = (next: LobbyZone) => {
    if (next === zones.zone && !hasQuery) return scrollLobbyToTop();
    trackInstantInteraction('lobby_filter_change', '/characters');
    cancelRestore();
    setRestoreSnapshot(null);
    setBatchNotice(null);
    setQuery('');
    if (next === zones.zone) return;
    const leaving = { sort, category, tailRequested, manualBatchChanged };
    const view = zones.enter(next, {
      ...leaving,
      renderLimit: effectiveLimit,
      scrollY: hasQuery ? 0 : window.scrollY,
    });
    setSort(view?.sort ?? 'recommended');
    setCategory(view?.category ?? null);
    setTailRequested(view?.tailRequested ?? false);
    setManualBatchChanged(view?.manualBatchChanged ?? false);
    setRenderLimit(view?.renderLimit ?? listBudget.initialRenderCount);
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

  if (isLoading) {
    return (
      <>
        {listHeader}
        {inWorld && !hasQuery ? (
          <LobbyWorldListSkeleton className={hiddenWhileRestoring} />
        ) : (
          <LobbyGridSkeleton className={hiddenWhileRestoring} />
        )}
      </>
    );
  }

  if (isError && !data) {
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

  if (characters.length === 0) {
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
    eagerImageCount: listBudget.eagerImageCount,
    highPriorityImageCount: listBudget.highPriorityImageCount,
    onImageSettled: handleImageSettled,
    onSelect: handleSelectCharacter,
  };

  return (
    <>
      {listHeader}
      {(renderAll ? search.items : filtered).length === 0 ? (
        <LobbyFilteredEmpty
          className={hiddenWhileRestoring}
          query={query}
          categoryLabel={getLobbyCategory(category)?.label ?? null}
          onClearCategory={() => handleCategoryChange(null)}
        />
      ) : inWorld && !hasQuery ? (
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
          onClick={() => void refetch()}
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
