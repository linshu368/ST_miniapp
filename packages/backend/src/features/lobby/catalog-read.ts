import type { PrismaClient } from '@prisma/client';
import { z } from 'zod';
import { isOfficialCreator } from '../creator/official.js';
import type { RecommendationCandidate } from './recommendation-ranking.js';

type Reader = Pick<PrismaClient, '$queryRaw'>;
export interface CatalogSnapshot<T> {
  fingerprint: string;
  value: T[];
}
const envelope = z.object({
  fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
  payload: z.unknown(),
});
const candidateRows = z.array(
  z.object({
    id: z.string().uuid(),
    tags: z.unknown(),
    can_explore: z.boolean().nullable(),
    listed_at_ms: z.number().nullable().optional(),
    creator_id: z.string().uuid().nullable().optional(),
  })
);
const featuredRows = z.array(z.object({ id: z.string().uuid() }));

/** Bound the caller's wait without retrying; a late driver result cannot refresh the cache. */
export async function readWithinBudget<T>(query: PromiseLike<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      query,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('Lobby database read deadline exceeded')), 12000);
        timer.unref();
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function readSnapshot<T>(
  rows: unknown[],
  previous: CatalogSnapshot<T> | null,
  decode: (payload: unknown) => T[]
): CatalogSnapshot<T> {
  if (rows.length !== 1) throw new Error('Lobby catalog snapshot is missing');
  const row = envelope.parse(rows[0]);
  if (row.payload === null) {
    // A missing payload is an explicit conditional response, never an empty catalog.
    if (!previous || previous.fingerprint !== row.fingerprint)
      throw new Error('Lobby catalog conditional response does not match its snapshot');
    return previous;
  }
  return { fingerprint: row.fingerprint, value: decode(row.payload) };
}

/** Revalidate the exact projection in PostgreSQL; transfer it only when it changed.
 * The caller retains its existing TTL/single-flight and owns this snapshot. No updated_at assumption.
 */
export async function readRecommendationCatalog(
  db: Reader,
  previous: CatalogSnapshot<RecommendationCandidate> | null
): Promise<CatalogSnapshot<RecommendationCandidate>> {
  const rows = await readWithinBudget(db.$queryRaw<unknown[]>`
    WITH cards AS MATERIALIZED (
      SELECT c.id,c.tags,(c.name ~ '[^[:space:]]' AND c.description ~ '[^[:space:]]') AS can_explore,
        l.sort_order,c.created_at,
        floor(extract(epoch FROM coalesce(l.last_listed_at, c.created_at)) * 1000)::bigint AS listed_at_ms,
        cr.owner_user_id AS creator_id
      FROM app_core.characters c
      JOIN app_core.character_listings l ON l.character_id=c.id
      LEFT JOIN app_core.character_creations cr ON cr.character_id=c.id
      WHERE NOT c.is_test
        AND l.enabled AND l.archived_at IS NULL
        AND (cr.character_id IS NULL OR (cr.state='ready' AND cr.visibility='public' AND cr.approved_revision IS NOT NULL))
      ORDER BY l.sort_order ASC,c.created_at DESC LIMIT 10000
    ), document AS MATERIALIZED (
      SELECT coalesce(jsonb_agg(jsonb_build_object(
          'id',id,'tags',tags,'can_explore',can_explore,'listed_at_ms',listed_at_ms,'creator_id',creator_id
        ) ORDER BY sort_order ASC,created_at DESC),'[]'::jsonb) AS payload FROM cards
    ), snapshot AS MATERIALIZED (
      SELECT payload,encode(sha256(convert_to(payload::text,'UTF8')),'hex') AS fingerprint FROM document
    ) SELECT fingerprint,CASE WHEN fingerprint=${previous?.fingerprint ?? null} THEN NULL ELSE payload END AS payload
      FROM snapshot
  `);
  return readSnapshot(rows, previous, (payload) =>
    candidateRows.parse(payload).map((row) => ({
      id: row.id,
      tags: Array.isArray(row.tags)
        ? row.tags.filter((tag): tag is string => typeof tag === 'string')
        : [],
      canExplore: row.can_explore === true,
      ...(typeof row.listed_at_ms === 'number' ? { listedAtMs: row.listed_at_ms } : {}),
      // 官方发布的不算同一个作者，否则推荐里最多只出一两张
      ...(row.creator_id && !isOfficialCreator(row.creator_id)
        ? { creatorId: row.creator_id }
        : {}),
    }))
  );
}

/** Featured eligibility uses the original uncapped visible set, independently of recommendation limits. */
export async function readFeaturedCatalog(
  db: Reader,
  previous: CatalogSnapshot<{ id: string }> | null
): Promise<CatalogSnapshot<{ id: string }>> {
  const rows = await readWithinBudget(db.$queryRaw<unknown[]>`
    WITH document AS MATERIALIZED (
      SELECT coalesce(jsonb_agg(jsonb_build_object('id',c.id)
        ORDER BY l.sort_order ASC,c.created_at DESC),'[]'::jsonb) AS payload
      FROM app_core.characters c JOIN app_core.character_listings l ON l.character_id=c.id
      WHERE l.enabled AND l.archived_at IS NULL AND (
        NOT EXISTS(SELECT 1 FROM app_core.character_creations cr WHERE cr.character_id=c.id)
        OR EXISTS(SELECT 1 FROM app_core.character_creations cr WHERE cr.character_id=c.id
          AND cr.state='ready' AND cr.visibility='public' AND cr.approved_revision IS NOT NULL))
    ), snapshot AS MATERIALIZED (
      SELECT payload,encode(sha256(convert_to(payload::text,'UTF8')),'hex') AS fingerprint FROM document
    ) SELECT fingerprint,CASE WHEN fingerprint=${previous?.fingerprint ?? null} THEN NULL ELSE payload END AS payload
      FROM snapshot
  `);
  return readSnapshot(rows, previous, (payload) => featuredRows.parse(payload));
}
