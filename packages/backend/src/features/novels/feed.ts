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
  type NovelAccess,
  type NovelFeedQuery,
  type NovelFeedZone,
  type NovelProgress,
  type NovelSummary,
  type UnlockNovelData,
} from '@miniapp/shared';
import {
  type CatalogSnapshot,
  adjustPlatformLikes,
  getCatalog,
  likeCount,
  novelAt,
} from './catalog.js';
import { reflowHardWraps, trialParagraphs } from './chapters.js';
import { NovelLockedError, chargeUnlock, paywallConfigFor, resolvePaywall } from './paywall.js';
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

/** 搜索时忽略专区（搜全库）；免费畅读不放付费书，不传专区按人气精选（全部） */
function zoneOf(query: NovelFeedQuery): NovelFeedZone {
  return query.q ? 'popular' : (query.zone ?? 'popular');
}

function matches(snapshot: CatalogSnapshot, index: number, query: NovelFeedQuery): boolean {
  const novel = novelAt(snapshot, index);
  if (zoneOf(query) === 'free' && paywallConfigFor(snapshot, index)) return false;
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

/** userId 为 null 是 Web 游客：没有点赞和进度，按同一天的游客种子排序。 */
export async function novelFeed(
  userId: string | null,
  query: NovelFeedQuery,
  nowMs = Date.now()
): Promise<FeedResult> {
  const [snapshot, state] = await Promise.all([
    getCatalog(),
    userId ? repo.userState(userId) : { liked: new Set<string>(), progress: new Map() },
  ]);
  const started = performance.now();
  const order = personalOrder({
    weights: snapshot.weights,
    idHashes: snapshot.idHashes,
    seedText: `${userId ?? 'guest'}|${beijingDayIndex(nowMs)}`,
    demoted: (i) => {
      const id = novelAt(snapshot, i).id;
      return state.liked.has(id) || state.progress.has(id);
    },
    seenFactor: snapshot.config.seen_factor,
  });
  const narrowed = Boolean(query.tag || query.q) || zoneOf(query) === 'free';
  const filtered = narrowed ? Array.from(order).filter((i) => matches(snapshot, i, query)) : order;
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

export async function novelDetail(userId: string | null, novelId: string): Promise<NovelDetail> {
  const { snapshot, index } = await listedIndex(novelId);
  const config = paywallConfigFor(snapshot, index);
  const [state, paywall] = await Promise.all([
    userId ? repo.novelState(userId, novelId) : { liked: false, progress: null },
    config ? resolvePaywall(userId, novelId, config) : null,
  ]);
  const chapterCount = novelAt(snapshot, index).chapterCount;
  return {
    ...summary(snapshot, index, state.liked),
    chapter_count: chapterCount,
    progress: progressDto(state.progress, chapterCount),
    paywall,
  };
}

export interface ChapterResult {
  chapter: NovelChapter;
  /** null = 免费书 */
  access: NovelAccess | null;
}

/**
 * 正文按权限给：免费书 / 会员 / 解锁过 → 全章；只能试读 → 第 1 章只给开头 trial_chars 字，第 2 章起拒绝。
 * 试读之外的正文不出服务端。
 */
export async function novelChapter(
  userId: string | null,
  novelId: string,
  chapterNo: number
): Promise<ChapterResult> {
  const { snapshot, index } = await listedIndex(novelId);
  const novel = novelAt(snapshot, index);
  if (chapterNo > novel.chapterCount) throw new NovelNotFoundError(`${novelId}#${chapterNo}`);
  const config = paywallConfigFor(snapshot, index);
  const access = config ? (await resolvePaywall(userId, novelId, config)).access : null;
  if (access === 'trial' && chapterNo > 1) throw new NovelLockedError(`${novelId}#${chapterNo}`);
  const body = await repo.chapterBody(novelId, chapterNo);
  if (body === null) throw new NovelNotFoundError(`${novelId}#${chapterNo}`);
  // 早先导入的书，库里存的还是硬折行原文，读取时接回
  const paragraphs = reflowHardWraps(body)
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean);
  const base = {
    novel_id: novelId,
    chapter_no: chapterNo,
    chapter_count: novel.chapterCount,
    title: `第 ${chapterNo} 章`,
  };
  if (access !== 'trial' || !config)
    return { access, chapter: { ...base, paragraphs, trial: null } };
  const trial = trialParagraphs(paragraphs, config.trial_chars);
  const chapterChars = paragraphs.reduce((sum, p) => sum + p.length, 0);
  return {
    access,
    chapter: {
      ...base,
      paragraphs: trial.paragraphs,
      trial: {
        chars: trial.chars,
        chapter_chars: Math.max(chapterChars, trial.chars),
        remaining_chars: Math.max(0, novel.charCount - trial.chars),
      },
    },
  };
}

export interface UnlockNovelResult {
  data: UnlockNovelData;
  mainCredits: number;
  bonusCredits: number;
}

export async function unlockNovel(
  userId: string,
  novelId: string,
  credits: number
): Promise<UnlockNovelResult> {
  const { snapshot, index } = await listedIndex(novelId);
  const config = paywallConfigFor(snapshot, index);
  if (!config)
    return { data: { outcome: 'free', charged_credits: 0 }, mainCredits: 0, bonusCredits: 0 };
  const result = await chargeUnlock(userId, novelId, config, credits);
  return {
    data: { outcome: result.outcome, charged_credits: result.chargedCredits },
    mainCredits: result.mainCredits,
    bonusCredits: result.bonusCredits,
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
