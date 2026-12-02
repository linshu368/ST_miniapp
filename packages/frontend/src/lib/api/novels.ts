'use client';

import {
  keepPreviousData,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
  type InfiniteData,
  type QueryClient,
} from '@tanstack/react-query';
import { useCallback, useEffect, useRef } from 'react';
import type {
  GetLikedNovelsData,
  GetNovelChapterData,
  GetNovelDetailData,
  GetNovelFeedData,
  NovelChapter,
  NovelDetail,
  NovelFeedZone,
  NovelSummary,
  SetNovelLikeData,
  UnlockNovelData,
} from '@miniapp/shared';
import { NOVEL_LOCKED_ERROR_CODE } from '@miniapp/shared';

import { useNovelToastStore } from '@/stores/novel-toast-store';
import { ApiClientError, apiClient } from './client';
import { paymentKeys } from './payment';
import { vipKeys } from './vip';

export const novelKeys = {
  all: ['novels'] as const,
  feed: (zone: NovelFeedZone, tag: string | null, q: string | null) =>
    [...novelKeys.all, 'feed', zone, tag, q] as const,
  feeds: () => [...novelKeys.all, 'feed'] as const,
  detail: (id: string) => [...novelKeys.all, 'detail', id] as const,
  chapter: (id: string, no: number) => [...novelKeys.all, 'chapter', id, no] as const,
  liked: () => [...novelKeys.all, 'liked'] as const,
};

const path = (id: string) => `/api/novels/${encodeURIComponent(id)}`;

/** 搜索时专区不生效（服务端搜全库），缓存也按全库记，切专区不重复请求同一个搜索词 */
export function useNovelFeedQuery(zone: NovelFeedZone, tag: string | null, q: string | null) {
  const scope: NovelFeedZone = q ? 'popular' : zone;
  return useInfiniteQuery({
    queryKey: novelKeys.feed(scope, tag, q),
    initialPageParam: null as string | null,
    queryFn: ({ pageParam, signal }) => {
      const params = new URLSearchParams();
      if (pageParam) params.set('cursor', pageParam);
      if (!q) params.set('zone', scope);
      if (tag) params.set('tag', tag);
      if (q) params.set('q', q);
      const qs = params.toString();
      return apiClient<GetNovelFeedData>(`/api/novels/feed${qs ? `?${qs}` : ''}`, {
        signal,
        timeoutMs: 10_000,
      });
    },
    getNextPageParam: (last) => last.next_cursor,
    // 同人同天顺序固定：缓存 5 分钟内回来不重排
    staleTime: 5 * 60_000,
    // 换标签 / 搜索词时先留着旧列表（页面变淡），新结果到了再换，避免整页塌成骨架、滚动位置乱跳
    placeholderData: keepPreviousData,
  });
}

export function useNovelDetailQuery(id: string | null) {
  return useQuery({
    queryKey: novelKeys.detail(id ?? ''),
    enabled: Boolean(id),
    queryFn: async ({ signal }) =>
      (await apiClient<GetNovelDetailData>(path(id!), { signal, timeoutMs: 8_000 })).novel,
    staleTime: 30_000,
  });
}

function fetchChapter(id: string, no: number, signal?: AbortSignal) {
  return apiClient<GetNovelChapterData>(`${path(id)}/chapters/${no}`, {
    signal,
    timeoutMs: 10_000,
  }).then((data) => data.chapter);
}

export function useNovelChapterQuery(id: string, no: number, enabled = true) {
  return useQuery({
    queryKey: novelKeys.chapter(id, no),
    queryFn: ({ signal }) => fetchChapter(id, no, signal),
    enabled,
    // 正文不变；付费书权限变化时由 refreshNovelAccess 显式失效
    staleTime: Infinity,
    // 「这一章要解锁」不是网络问题，不重试
    retry: (count, error) => !isNovelLockedError(error) && count < 3,
    gcTime: 30 * 60_000,
  });
}

/** 读到章内 70% 时预取下一章，翻章不用等 */
export function prefetchNovelChapter(client: QueryClient, id: string, no: number) {
  return client.prefetchQuery({
    queryKey: novelKeys.chapter(id, no),
    queryFn: ({ signal }) => fetchChapter(id, no, signal),
    staleTime: Infinity,
  });
}

export function readCachedChapter(client: QueryClient, id: string, no: number) {
  return client.getQueryData<NovelChapter>(novelKeys.chapter(id, no));
}

// —— 付费书 ——

export function isNovelLockedError(error: unknown): boolean {
  return error instanceof ApiClientError && error.code === NOVEL_LOCKED_ERROR_CODE;
}

/**
 * 权限可能变了（刚开通 VIP、刚解锁、从会员页 / 充值页回来）：先拿新详情，再让本书已读到的章节重新取。
 * 章节平时永不过期，这里必须显式失效，否则开通后看到的还是试读版。
 */
export async function refreshNovelAccess(client: QueryClient, id: string) {
  void client.invalidateQueries({ queryKey: vipKeys.status });
  void client.invalidateQueries({ queryKey: paymentKeys.wallet() });
  await client.invalidateQueries({ queryKey: novelKeys.detail(id) });
  await client.invalidateQueries({ queryKey: [...novelKeys.all, 'chapter', id] });
}

/** 星尘单本解锁：credits 是用户看到并确认的价格 */
export function useNovelUnlock(id: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (credits: number) =>
      apiClient<UnlockNovelData>(`${path(id)}/unlock`, {
        method: 'POST',
        body: JSON.stringify({ credits }),
        timeoutMs: 15_000,
      }),
    onSettled: () => refreshNovelAccess(client, id),
  });
}

export function useLikedNovelsQuery(enabled = true) {
  return useInfiniteQuery({
    queryKey: novelKeys.liked(),
    enabled,
    initialPageParam: null as string | null,
    queryFn: ({ pageParam, signal }) =>
      apiClient<GetLikedNovelsData>(
        `/api/novels/liked${pageParam ? `?cursor=${encodeURIComponent(pageParam)}` : ''}`,
        { signal, timeoutMs: 8_000 }
      ),
    getNextPageParam: (last) => last.next_cursor,
    staleTime: 30_000,
    // 取消喜欢的行要留到离开页面：回到前台不自动刷新
    refetchOnWindowFocus: false,
  });
}

// —— 喜欢（= 收藏）——

function patchSummary<T extends NovelSummary>(
  item: T,
  id: string,
  liked: boolean,
  count?: number
): T {
  if (item.id !== id) return item;
  const delta = item.liked === liked ? 0 : liked ? 1 : -1;
  return { ...item, liked, like_count: count ?? Math.max(0, item.like_count + delta) };
}

/** 一次改所有缓存里同一本书的爱心与数字：列表、继续阅读、详情、收藏 */
function patchLike(client: QueryClient, id: string, liked: boolean, count?: number) {
  client.setQueriesData<InfiniteData<GetNovelFeedData>>({ queryKey: novelKeys.feeds() }, (data) =>
    data
      ? {
          ...data,
          pages: data.pages.map((page) => ({
            ...page,
            items: page.items.map((item) => patchSummary(item, id, liked, count)),
            continue_reading: page.continue_reading
              ? {
                  ...page.continue_reading,
                  novel: patchSummary(page.continue_reading.novel, id, liked, count),
                }
              : null,
          })),
        }
      : data
  );
  client.setQueryData<NovelDetail>(novelKeys.detail(id), (data) =>
    data ? patchSummary(data, id, liked, count) : data
  );
  client.setQueryData<InfiniteData<GetLikedNovelsData>>(novelKeys.liked(), (data) =>
    data
      ? {
          ...data,
          pages: data.pages.map((page) => ({
            ...page,
            items: page.items.map((item) => patchSummary(item, id, liked, count)),
          })),
        }
      : data
  );
}

// 「收进创作 › 收藏」只在前几次提示，之后只说「已喜欢」，不反复打扰
const LIKE_HINT_KEY = 'st_miniapp_novel_like_hint_v1';
const LIKE_HINT_TIMES = 3;
function likedMessage(): string {
  try {
    const seen = Number(window.localStorage.getItem(LIKE_HINT_KEY)) || 0;
    if (seen >= LIKE_HINT_TIMES) return '已喜欢';
    window.localStorage.setItem(LIKE_HINT_KEY, String(seen + 1));
  } catch {
    // 存储不可用：照常给完整提示
  }
  return '已喜欢，收进「创作 › 收藏」';
}

// 连点只算最后一次：每本书只保留「最终想要的状态」，同一时间最多一个请求在路上，
// 请求回来时若想要的状态又变了，再发一次。
const desired = new Map<string, boolean>();
const inflight = new Set<string>();

async function syncLike(client: QueryClient, id: string, onError: () => void) {
  if (inflight.has(id)) return;
  inflight.add(id);
  try {
    for (;;) {
      const want = desired.get(id);
      if (want === undefined) return;
      const result = await apiClient<SetNovelLikeData>(`${path(id)}/like`, {
        method: 'PUT',
        body: JSON.stringify({ liked: want }),
        timeoutMs: 8_000,
      });
      if (desired.get(id) === want) {
        desired.delete(id);
        patchLike(client, id, result.liked, result.like_count);
        void client.invalidateQueries({ queryKey: novelKeys.liked(), refetchType: 'none' });
        return;
      }
    }
  } catch {
    desired.delete(id);
    onError();
    // 超时可能已经写成功：不猜，回读真实状态
    void client.invalidateQueries({ queryKey: novelKeys.all });
  } finally {
    inflight.delete(id);
  }
}

export function useNovelLike() {
  const client = useQueryClient();
  const show = useNovelToastStore((state) => state.show);
  return useCallback(
    (novel: Pick<NovelSummary, 'id' | 'liked'>) => {
      const id = novel.id;
      const next = !(desired.get(id) ?? novel.liked);
      desired.set(id, next);
      patchLike(client, id, next);
      show(next ? likedMessage() : '已取消喜欢');
      void syncLike(client, id, () => show('没能保存，请稍后再试'));
    },
    [client, show]
  );
}

// —— 阅读进度 ——

const PROGRESS_THROTTLE_MS = 15_000;

/** 换章立即存；阅读中最多 15 秒存一次；离开页面用 keepalive 补存。失败静默，不打断阅读。 */
export function useNovelProgressSaver(id: string) {
  const client = useQueryClient();
  const latest = useRef<{ chapter_no: number; position: number } | null>(null);
  const sent = useRef<{ chapter_no: number; position: number; at: number } | null>(null);

  const send = useCallback(
    (keepalive = false) => {
      const value = latest.current;
      if (!value) return;
      const prev = sent.current;
      if (
        prev &&
        prev.chapter_no === value.chapter_no &&
        Math.abs(prev.position - value.position) < 0.005
      )
        return;
      sent.current = { ...value, at: Date.now() };
      void apiClient(`${path(id)}/progress`, {
        method: 'PUT',
        body: JSON.stringify(value),
        timeoutMs: 8_000,
        keepalive,
        queuePriority: 'background',
      })
        .then(() => {
          client.setQueryData<NovelDetail>(novelKeys.detail(id), (data) =>
            data ? { ...data, progress: value } : data
          );
          void client.invalidateQueries({ queryKey: novelKeys.feeds(), refetchType: 'none' });
        })
        .catch(() => {
          sent.current = prev;
        });
    },
    [client, id]
  );

  const report = useCallback(
    (chapterNo: number, position: number) => {
      const value = { chapter_no: chapterNo, position: Math.min(1, Math.max(0, position)) };
      latest.current = value;
      const prev = sent.current;
      if (!prev || prev.chapter_no !== chapterNo || Date.now() - prev.at >= PROGRESS_THROTTLE_MS)
        send();
    },
    [send]
  );

  useEffect(() => {
    const flush = () => send(true);
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') flush();
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', flush);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', flush);
      flush();
    };
  }, [send]);

  return report;
}
