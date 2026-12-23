/** 年终回顾挂在进场摘要里的那一段：活动期内、有资格的人才有。读不出来就不带，不影响公告。 */
import type { FastifyBaseLogger } from 'fastify';
import {
  YEAR_REVIEW_CONFIG_KEY,
  YearReviewConfigSchema,
  type YearReviewConfig,
  type YearReviewEntry,
} from '@miniapp/shared';
import { fetchRuntimeConfigEntry } from '../../platform/runtime-config.js';
import { yearReviewBook } from './book.js';
import { readYearReviewRow, type YearReviewRow } from './repository.js';

/** 摘要里还有公告，这一段不许拖慢它：到点没读出来就当没有，下次打开再说 */
const READ_TIMEOUT_MS = 400;

export type YearReviewPhase = 'off' | 'preload' | 'open';

/** 缺失、不合法、已关闭都按没有这个功能处理。 */
export async function readYearReviewConfig(): Promise<YearReviewConfig | null> {
  const entry = await fetchRuntimeConfigEntry(YEAR_REVIEW_CONFIG_KEY);
  const parsed = YearReviewConfigSchema.safeParse(entry?.value);
  return parsed.success && parsed.data.enabled ? parsed.data : null;
}

export function yearReviewPhase(
  config: YearReviewConfig,
  userId: string,
  now: number
): YearReviewPhase {
  if (now >= Date.parse(config.close_at)) return 'off';
  if (now >= Date.parse(config.open_at) || config.preview_user_ids.includes(userId)) return 'open';
  return now >= Date.parse(config.preload_at) ? 'preload' : 'off';
}

export function toYearReviewEntry(
  manifestUrl: string,
  phase: Exclude<YearReviewPhase, 'off'>,
  row: YearReviewRow
): YearReviewEntry | undefined {
  if (phase === 'preload') return { manifest_url: manifestUrl, stats: null, auto_show: false };
  // 数字还没算好，或者对话都删了：没有可放的内容。
  if (!row.joined_rank || !row.first_chat_date || !row.favorite_rounds) return undefined;
  return {
    manifest_url: manifestUrl,
    stats: {
      joined_rank: row.joined_rank,
      first_chat_date: row.first_chat_date,
      book: yearReviewBook(row.total_chars ?? 0),
      character_count: row.character_count ?? 1,
      favorite_rounds: row.favorite_rounds,
      memory_count: row.memory_count ?? 0,
    },
    auto_show: !row.shown,
  };
}

export async function readYearReviewEntry(
  userId: string,
  log: FastifyBaseLogger
): Promise<YearReviewEntry | undefined> {
  const started = Date.now();
  try {
    const config = await readYearReviewConfig();
    if (!config) return undefined;
    const phase = yearReviewPhase(config, userId, started);
    if (phase === 'off') return undefined;
    const row = await readYearReviewRow(userId, AbortSignal.timeout(READ_TIMEOUT_MS));
    return row ? toYearReviewEntry(config.manifest_url, phase, row) : undefined;
  } catch (err) {
    log.warn(
      { err, event: 'year_review.degraded', duration_ms: Date.now() - started },
      'year review entry skipped'
    );
    return undefined;
  }
}
