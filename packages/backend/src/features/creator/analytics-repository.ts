import {
  CreatorAnalyticsDataSchema,
  type CreatorAnalyticsData,
  type CreatorAnalyticsQuery,
} from '@miniapp/shared';
import { prisma } from '../../lib/db.js';
import { createLogger } from '../../lib/logger.js';
import { resolvePublicCreatorCoverUrls } from './covers.js';
import { toCharacterComment } from '../character-social/repository.js';
import { buildCreatorAnalyticsQuery } from './analytics-query.js';

const ANALYTICS_CACHE_TTL_MS = 30_000;
const ANALYTICS_CACHE_MAX = 200;

const analyticsCache = new Map<string, { expiresAt: number; data: CreatorAnalyticsData }>();
const analyticsInflight = new Map<string, Promise<CreatorAnalyticsData>>();

export function clearCreatorAnalyticsCache(): void {
  analyticsCache.clear();
  analyticsInflight.clear();
}

function row(input: unknown): Record<string, unknown> {
  if (!input || typeof input !== 'object' || Array.isArray(input))
    throw new Error('Invalid analytics row');
  return input as Record<string, unknown>;
}
function list(input: unknown): unknown[] {
  if (!Array.isArray(input)) throw new Error('Invalid analytics list');
  return input;
}

function collectCoverAssetIds(items: unknown[]): string[] {
  const ids: string[] = [];
  for (const item of items) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const asset = (item as Record<string, unknown>).cover_asset_id;
    if (typeof asset === 'string' && asset) ids.push(asset);
  }
  return ids;
}

function cacheKeyOf(ownerId: string, query: CreatorAnalyticsQuery): string {
  return JSON.stringify([
    ownerId,
    query.period,
    query.section,
    query.character_id ?? '',
    query.sort ?? '',
    query.page ?? 1,
    query.page_size ?? 20,
    query.as_of ?? '',
  ]);
}

async function loadCreatorAnalytics(
  ownerId: string,
  query: CreatorAnalyticsQuery
): Promise<CreatorAnalyticsData> {
  const rows = await prisma.$transaction(
    async (tx) => {
      await tx.$executeRaw`SET TRANSACTION READ ONLY`;
      await tx.$executeRaw`SET LOCAL statement_timeout = '6s'`;
      return tx.$queryRaw<Array<{ allowed: boolean; data: Record<string, unknown> }>>(
        buildCreatorAnalyticsQuery(ownerId, query)
      );
    },
    { maxWait: 2_000, timeout: 8_000 }
  );
  const result = rows[0];
  if (!result?.allowed)
    throw Object.assign(new Error('Character not owned'), { code: 'NOT_FOUND' });

  const data = result.data;
  const coverTargets: unknown[] = [];
  if (query.section === 'overview') {
    coverTargets.push(...list(data.works));
    if (data.selected) coverTargets.push(data.selected);
  } else if (query.section === 'characters' || query.section === 'works') {
    coverTargets.push(...list(data.items));
  }
  // 批量直连查询并批量签名，替代逐行 resolveCreatorCoverUrl 串行 REST。
  const assetIds = collectCoverAssetIds(coverTargets);
  const coverMap =
    assetIds.length > 0
      ? await resolvePublicCreatorCoverUrls(assetIds, createLogger('creator').sys)
      : new Map<string, string>();
  const attachCover = (input: unknown) => {
    const parsed = row(input);
    const asset = typeof parsed.cover_asset_id === 'string' ? parsed.cover_asset_id : null;
    return { ...parsed, cover_url: asset ? (coverMap.get(asset) ?? null) : null };
  };
  const comment = (input: unknown) => {
    const parsed = row(input);
    if (
      typeof parsed.id !== 'string' ||
      typeof parsed.user_id !== 'string' ||
      typeof parsed.body !== 'string' ||
      typeof parsed.created_at !== 'string'
    )
      throw new Error('Invalid analytics comment');
    const { user_id: _userId, ...rest } = parsed;
    return {
      ...rest,
      author: toCharacterComment(
        {
          id: parsed.id,
          user_id: parsed.user_id,
          body: parsed.body,
          created_at: parsed.created_at,
        },
        ownerId
      ).author,
    };
  };

  if (query.section === 'overview') {
    data.works = list(data.works).map(attachCover);
    data.selected = data.selected ? attachCover(data.selected) : null;
    data.feedback = list(data.feedback).map(comment);
  } else if (query.section === 'characters' || query.section === 'works') {
    data.items = list(data.items).map(attachCover);
  } else if (query.section === 'feedback') {
    data.items = list(data.items).map(comment);
  }
  // Runtime validation also strips internal asset IDs / comment identities before returning to the browser.
  return CreatorAnalyticsDataSchema.parse(data);
}

export async function getCreatorAnalytics(
  ownerId: string,
  query: CreatorAnalyticsQuery
): Promise<CreatorAnalyticsData> {
  const key = cacheKeyOf(ownerId, query);
  const cached = analyticsCache.get(key);
  if (cached && cached.expiresAt > Date.now()) return cached.data;

  const existing = analyticsInflight.get(key);
  if (existing) return existing;

  const task = loadCreatorAnalytics(ownerId, query)
    .then((data) => {
      if (analyticsCache.has(key)) analyticsCache.delete(key);
      while (analyticsCache.size >= ANALYTICS_CACHE_MAX) {
        const oldest = analyticsCache.keys().next().value;
        if (!oldest) break;
        analyticsCache.delete(oldest);
      }
      analyticsCache.set(key, { expiresAt: Date.now() + ANALYTICS_CACHE_TTL_MS, data });
      return data;
    })
    .finally(() => {
      if (analyticsInflight.get(key) === task) analyticsInflight.delete(key);
    });
  analyticsInflight.set(key, task);
  return task;
}
