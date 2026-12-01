/**
 * 小说目录快照：进程内常驻，列表排序不查书库。
 *
 * - 只含上架小说的展示字段与排序输入（全库 1 万本约 4MB）。
 * - 首个请求等待加载（最多 12s）；之后过期（10 分钟）先用旧快照、后台刷新，刷新失败保留旧快照。
 * - 本站喜欢数每次刷新时聚合；本进程内的喜欢写入立即修正计数，其他副本最多晚 10 分钟。
 * - 运营配置 novel_feed_config / novel_paywall_config 随快照一起读；没配或配坏用默认值（读失败沿用上次）并 warn。
 */
import {
  DEFAULT_NOVEL_FEED_CONFIG,
  DEFAULT_NOVEL_PAYWALL_CONFIG,
  NOVEL_FEED_CONFIG_KEY,
  NOVEL_PAYWALL_CONFIG_KEY,
  NOVEL_TAGS,
  NovelFeedConfigSchema,
  NovelPaywallConfigSchema,
  type NovelFeedConfig,
  type NovelPaywallConfig,
} from '@miniapp/shared';
import type { z } from 'zod';
import { prisma } from '../../lib/db.js';
import { createLogger } from '../../lib/logger.js';
import { fetchRuntimeConfigEntry } from '../../platform/runtime-config.js';
import { hashText, hotPeriod, pickHot, qualityWeight } from './ranking.js';

const REFRESH_MS = 10 * 60_000;
const LOAD_BUDGET_MS = 12_000;
const CONFIG_READ_MS = 2_000;
const logger = createLogger('novels');

export interface CatalogNovel {
  id: string;
  title: string;
  summary: string;
  tags: string[];
  stars: number;
  chapterCount: number;
  charCount: number;
}

export interface CatalogSnapshot {
  novels: CatalogNovel[];
  index: Map<string, number>;
  idHashes: Uint32Array;
  platformLikes: Int32Array;
  weights: Float64Array;
  config: NovelFeedConfig;
  paywall: NovelPaywallConfig;
  /** 标签库内的标签按上架小说数从多到少 */
  topTags: string[];
  loadedAt: number;
  hot: { period: number; indices: number[] } | null;
}

interface NovelRow {
  id: string;
  title: string;
  summary: string;
  tags: string[];
  source_star_count: number;
  chapter_count: number;
  char_count: number;
}

export class NovelCatalogUnavailableError extends Error {}

let current: CatalogSnapshot | null = null;
let loading: Promise<CatalogSnapshot> | null = null;

export async function withDeadline<T>(work: PromiseLike<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} deadline exceeded`)), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** 读一个托管配置：没配 → 默认值；配坏 → 默认值并 warn；读失败 → 沿用上次（没有上次用默认值）并 warn */
async function readConfig<T>(
  key: string,
  schema: z.ZodType<T>,
  fallback: T,
  previous: T | undefined
): Promise<T> {
  try {
    const entry = await fetchRuntimeConfigEntry(key, AbortSignal.timeout(CONFIG_READ_MS));
    if (!entry) return fallback;
    const parsed = schema.safeParse(entry.value);
    if (parsed.success) return parsed.data;
    logger.warn(
      { event: 'novels.config.invalid', config_key: key, config_version: entry.version },
      `${key} 配坏，使用默认值`
    );
    return fallback;
  } catch (err) {
    logger.warn({ event: 'novels.config.read_failed', config_key: key, err }, `${key} 读取失败`);
  }
  return previous ?? fallback;
}

function build(
  rows: NovelRow[],
  likeRows: Array<{ novel_id: string; n: number }>,
  config: NovelFeedConfig
) {
  const novels: CatalogNovel[] = rows.map((row) => ({
    id: row.id,
    title: row.title,
    summary: row.summary,
    tags: row.tags,
    stars: row.source_star_count,
    chapterCount: row.chapter_count,
    charCount: row.char_count,
  }));
  const index = new Map(novels.map((novel, i) => [novel.id, i]));
  const platformLikes = new Int32Array(novels.length);
  for (const { novel_id, n } of likeRows) {
    const i = index.get(novel_id);
    if (i !== undefined) platformLikes[i] = n;
  }
  const idHashes = Uint32Array.from(novels, (novel) => hashText(novel.id));
  const weights = Float64Array.from(novels, (novel, i) =>
    qualityWeight(novel.stars, platformLikes[i] ?? 0, config)
  );
  const tagCounts = new Map<string, number>();
  for (const novel of novels)
    for (const tag of novel.tags)
      if (NOVEL_TAGS.has(tag)) tagCounts.set(tag, (tagCounts.get(tag) ?? 0) + 1);
  const topTags = [...tagCounts].sort((a, b) => b[1] - a[1]).map(([tag]) => tag);
  return { novels, index, idHashes, platformLikes, weights, topTags };
}

async function load(): Promise<CatalogSnapshot> {
  const started = performance.now();
  const [rows, likeRows, config, paywall] = await withDeadline(
    Promise.all([
      prisma.$queryRaw<NovelRow[]>`
        SELECT id::text AS id, title, summary, tags, source_star_count, chapter_count, char_count
          FROM app_core.novels WHERE status = 'listed'`,
      prisma.$queryRaw<Array<{ novel_id: string; n: number }>>`
        SELECT novel_id::text AS novel_id, count(*)::int AS n
          FROM features.novel_likes GROUP BY novel_id`,
      readConfig(
        NOVEL_FEED_CONFIG_KEY,
        NovelFeedConfigSchema,
        DEFAULT_NOVEL_FEED_CONFIG,
        current?.config
      ),
      readConfig(
        NOVEL_PAYWALL_CONFIG_KEY,
        NovelPaywallConfigSchema,
        DEFAULT_NOVEL_PAYWALL_CONFIG,
        current?.paywall
      ),
    ]),
    LOAD_BUDGET_MS,
    'novel catalog load'
  );
  const snapshot: CatalogSnapshot = {
    ...build(rows, likeRows, config),
    config,
    paywall,
    loadedAt: Date.now(),
    hot: null,
  };
  logger.info(
    {
      event: 'novels.catalog',
      operation: 'novels.catalog.refresh',
      outcome: 'succeeded',
      row_count: rows.length,
      duration_ms: Math.round(performance.now() - started),
    },
    '小说目录快照已加载'
  );
  return snapshot;
}

function startLoad(): Promise<CatalogSnapshot> {
  loading ??= load()
    .then((snapshot) => {
      current = snapshot;
      return snapshot;
    })
    .catch((err: unknown) => {
      logger.warn(
        {
          event: 'novels.catalog',
          operation: 'novels.catalog.refresh',
          outcome: current ? 'degraded' : 'failed',
          kept_previous: Boolean(current),
          catalog_age_ms: current ? Date.now() - current.loadedAt : null,
          err,
        },
        '小说目录快照加载失败'
      );
      if (current) return current;
      throw new NovelCatalogUnavailableError('novel catalog unavailable', { cause: err });
    })
    .finally(() => {
      loading = null;
    });
  return loading;
}

/** 取当前快照：第一次等加载；过期则后台刷新、立即返回旧快照 */
export async function getCatalog(): Promise<CatalogSnapshot> {
  if (!current) return startLoad();
  if (Date.now() - current.loadedAt > REFRESH_MS) void startLoad();
  return current;
}

/** 本进程内喜欢写入后修正计数与权重（只在真正新增 / 删除时调用） */
export function adjustPlatformLikes(snapshot: CatalogSnapshot, novelId: string, delta: 1 | -1) {
  const i = snapshot.index.get(novelId);
  const novel = i === undefined ? undefined : snapshot.novels[i];
  if (i === undefined || !novel) return;
  const next = Math.max(0, (snapshot.platformLikes[i] ?? 0) + delta);
  snapshot.platformLikes[i] = next;
  snapshot.weights[i] = qualityWeight(novel.stars, next, snapshot.config);
}

/** 快照下标 → 小说；下标都来自快照自身，越界说明有 bug，直接抛 */
export function novelAt(snapshot: CatalogSnapshot, index: number): CatalogNovel {
  const novel = snapshot.novels[index];
  if (!novel) throw new Error(`novel catalog index out of range: ${index}`);
  return novel;
}

export function likeCount(snapshot: CatalogSnapshot, index: number): number {
  return novelAt(snapshot, index).stars + (snapshot.platformLikes[index] ?? 0);
}

/** 当前周期的热门榜下标（每个快照每个周期只算一次） */
export function hotIndices(snapshot: CatalogSnapshot, nowMs: number): number[] {
  const { config } = snapshot;
  const period = hotPeriod(nowMs, config.hot_rotation_days);
  if (snapshot.hot?.period === period) return snapshot.hot.indices;
  const candidates: number[] = [];
  snapshot.novels.forEach((novel, i) => {
    if (novel.stars >= config.hot_min_stars) candidates.push(i);
  });
  const indices = pickHot({
    candidates,
    idHashes: snapshot.idHashes,
    period,
    size: config.hot_size,
  });
  snapshot.hot = { period, indices };
  return indices;
}

/** 仅供测试：清空进程内快照 */
export function resetNovelCatalogForTest() {
  current = null;
  loading = null;
}
