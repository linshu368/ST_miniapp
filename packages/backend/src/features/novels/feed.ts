/**
 * 小说接口的组装层：目录快照 + 用户状态 → shared DTO。
 */
import {
  NOVEL_FEED_PAGE_SIZE,
  NOVEL_LIKED_PAGE_SIZE,
  type GetLikedNovelsData,
  type GetNovelFeedData,
  type NovelChapter,
  type NovelContinueReading,
  type NovelDetail,
  type NovelFeedQuery,
  type NovelProgress,
  type NovelSummary,
} from '@miniapp/shared';
import {
  type CatalogSnapshot,
  adjustPlatformLikes,
  getCatalog,
  hotIndices,
  likeCount,
  novelAt,
} from './catalog.js';
import { beijingDayIndex, personalOrder } from './ranking.js';
import { NovelRepository, type ProgressRow, type UserNovelState } from './repository.js';

const repo = new NovelRepository();
const TOP_TAGS = 9;

export class NovelNotFoundError extends Error {}

function summary(snapshot: CatalogSnapshot, index: number, liked: boolean): NovelSummary {
  const novel = novelAt(snapshot, index);
  return {
    id: novel.id,
    title: novel.title,
    summary: novel.summary,
    tags: novel.tags,
    like_count: likeCount(snapshot, index),
    liked,
  };
}

function progressDto(
  row: ProgressRow | null | undefined,
  chapterCount: number
): NovelProgress | null {
  if (!row) return null;
  // 重导后章数可能变少：进度夹到最后一章
  return { chapter_no: Math.min(row.chapter_no, chapterCount), position: row.position };
}

function continueReading(
  snapshot: CatalogSnapshot,
  state: UserNovelState
): NovelContinueReading | null {
  let latest: ProgressRow | null = null;
  for (const row of state.progress.values()) {
    if (!snapshot.index.has(row.novel_id)) continue;
    if (!latest || row.updated_at > latest.updated_at) latest = row;
  }
  if (!latest) return null;
  const index = snapshot.index.get(latest.novel_id)!;
  const chapterCount = novelAt(snapshot, index).chapterCount;
  return {
    novel: summary(snapshot, index, state.liked.has(latest.novel_id)),
    chapter_count: chapterCount,
    progress: progressDto(latest, chapterCount)!,
  };
}

function matches(snapshot: CatalogSnapshot, index: number, query: NovelFeedQuery): boolean {
  const novel = novelAt(snapshot, index);
  if (query.tag && !novel.tags.includes(query.tag)) return false;
  if (
    query.q &&
    !novel.title.includes(query.q) &&
    !novel.tags.some((tag) => tag.includes(query.q!))
  )
    return false;
  return true;
}

export interface FeedResult {
  data: GetNovelFeedData;
  rankMs: number;
}

export async function novelFeed(
  userId: string,
  query: NovelFeedQuery,
  nowMs = Date.now()
): Promise<FeedResult> {
  const [snapshot, state] = await Promise.all([getCatalog(), repo.userState(userId)]);
  const started = performance.now();
  const order = personalOrder({
    weights: snapshot.weights,
    idHashes: snapshot.idHashes,
    seedText: `${userId}|${beijingDayIndex(nowMs)}`,
    demoted: (i) => {
      const id = novelAt(snapshot, i).id;
      return state.liked.has(id) || state.progress.has(id);
    },
    seenFactor: snapshot.config.seen_factor,
  });
  const filtered =
    query.tag || query.q ? Array.from(order).filter((i) => matches(snapshot, i, query)) : order;
  const rankMs = performance.now() - started;
  const offset = query.cursor ? Number(query.cursor) : 0;
  const end = offset + NOVEL_FEED_PAGE_SIZE;
  const items = Array.from(filtered.slice(offset, end), (i) =>
    summary(snapshot, i, state.liked.has(novelAt(snapshot, i).id))
  );
  const firstPage = offset === 0 && !query.tag && !query.q;
  return {
    rankMs,
    data: {
      hot: firstPage
        ? hotIndices(snapshot, nowMs).map((i) =>
            summary(snapshot, i, state.liked.has(novelAt(snapshot, i).id))
          )
        : null,
      top_tags: firstPage ? snapshot.topTags.slice(0, TOP_TAGS) : null,
      continue_reading: firstPage ? continueReading(snapshot, state) : null,
      items,
      next_cursor: end < filtered.length ? String(end) : null,
    },
  };
}

async function listedIndex(novelId: string): Promise<{ snapshot: CatalogSnapshot; index: number }> {
  const snapshot = await getCatalog();
  const index = snapshot.index.get(novelId);
  if (index === undefined) throw new NovelNotFoundError(novelId);
  return { snapshot, index };
}

export async function novelDetail(userId: string, novelId: string): Promise<NovelDetail> {
  const { snapshot, index } = await listedIndex(novelId);
  const state = await repo.novelState(userId, novelId);
  const chapterCount = novelAt(snapshot, index).chapterCount;
  return {
    ...summary(snapshot, index, state.liked),
    chapter_count: chapterCount,
    progress: progressDto(state.progress, chapterCount),
  };
}

export async function novelChapter(novelId: string, chapterNo: number): Promise<NovelChapter> {
  const { snapshot, index } = await listedIndex(novelId);
  const chapterCount = novelAt(snapshot, index).chapterCount;
  if (chapterNo > chapterCount) throw new NovelNotFoundError(`${novelId}#${chapterNo}`);
  const body = await repo.chapterBody(novelId, chapterNo);
  if (body === null) throw new NovelNotFoundError(`${novelId}#${chapterNo}`);
  return {
    novel_id: novelId,
    chapter_no: chapterNo,
    chapter_count: chapterCount,
    title: `第 ${chapterNo} 章`,
    paragraphs: body
      .split(/\n+/)
      .map((line) => line.trim())
      .filter(Boolean),
  };
}

export async function setNovelLike(userId: string, novelId: string, liked: boolean) {
  const { snapshot, index } = await listedIndex(novelId);
  const changed = await repo.setLike(userId, novelId, liked);
  if (changed) adjustPlatformLikes(snapshot, novelId, liked ? 1 : -1);
  return { liked, like_count: likeCount(snapshot, index) };
}

export async function saveNovelProgress(
  userId: string,
  novelId: string,
  chapterNo: number,
  position: number
) {
  const { snapshot, index } = await listedIndex(novelId);
  const chapterCount = novelAt(snapshot, index).chapterCount;
  await repo.setProgress(userId, novelId, Math.min(chapterNo, chapterCount), position);
}

export async function likedNovels(
  userId: string,
  cursor: string | undefined
): Promise<GetLikedNovelsData> {
  const offset = cursor ? Number(cursor) : 0;
  const [snapshot, ids, state] = await Promise.all([
    getCatalog(),
    repo.likedPage(userId, offset, NOVEL_LIKED_PAGE_SIZE),
    repo.userState(userId),
  ]);
  const page = ids.slice(0, NOVEL_LIKED_PAGE_SIZE);
  const items = page.flatMap((id) => {
    const index = snapshot.index.get(id);
    if (index === undefined) return []; // 已下架
    return [
      {
        ...summary(snapshot, index, true),
        progress: progressDto(state.progress.get(id), novelAt(snapshot, index).chapterCount),
      },
    ];
  });
  return {
    items,
    next_cursor: ids.length > NOVEL_LIKED_PAGE_SIZE ? String(offset + NOVEL_LIKED_PAGE_SIZE) : null,
  };
}
