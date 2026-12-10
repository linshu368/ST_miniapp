import {
  DEFAULT_LOBBY_QUALITY_V2_CONFIG,
  QUALIFIED_V2_QUALITY_VERSION,
  type LobbyQualityV2Config,
} from '@miniapp/shared';
import type { RankingDbClient } from './ranking-stats.js';
import type { CardQualityV2Score } from './quality-score-v2.js';

/** Retain 180 days of Shanghai weekly snapshots per docs/db/registry.yaml */
const WEEKLY_SNAPSHOT_RETENTION_DAYS = 180;

async function upsertWeeklyQualitySnapshots(db: RankingDbClient, payload: string): Promise<void> {
  await db.$executeRaw`
    INSERT INTO features.lobby_quality_weekly_snapshots (
      week_start_date, character_id, n_c, n_eff, exposure_n_eff, cumulative_vet_evidence,
      score, score_sd, attraction_score, depth_score, value_score,
      below_median_prob, is_low_candidate, is_unattended, anchor_version, evaluated_at
    )
    SELECT
      date_trunc('week', (now() AT TIME ZONE 'Asia/Shanghai'))::date,
      t.character_id, t.n_c, t.n_eff, t.exposure_n_eff, t.cumulative_vet_evidence,
      t.score, t.score_sd, t.attraction_score, t.depth_score, t.value_score,
      t.below_median_prob, t.is_low_candidate, t.is_unattended, t.anchor_version, now()
    FROM jsonb_to_recordset(${payload}::jsonb) AS t(
      character_id            uuid,
      n_c                     integer,
      cumulative_vet_evidence bigint,
      n_eff                   numeric,
      exposure_n_eff          numeric,
      score                   numeric,
      score_sd                numeric,
      attraction_score        numeric,
      depth_score             numeric,
      value_score             numeric,
      below_median_prob       numeric,
      is_low_candidate        boolean,
      is_unattended           boolean,
      anchor_version          text
    )
    WHERE EXISTS (SELECT 1 FROM app_core.characters c WHERE c.id = t.character_id)
    ON CONFLICT (week_start_date, character_id) DO UPDATE SET
      n_c                     = EXCLUDED.n_c,
      n_eff                   = EXCLUDED.n_eff,
      exposure_n_eff          = EXCLUDED.exposure_n_eff,
      cumulative_vet_evidence = EXCLUDED.cumulative_vet_evidence,
      score                   = EXCLUDED.score,
      score_sd                = EXCLUDED.score_sd,
      attraction_score        = EXCLUDED.attraction_score,
      depth_score             = EXCLUDED.depth_score,
      value_score             = EXCLUDED.value_score,
      below_median_prob       = EXCLUDED.below_median_prob,
      is_low_candidate        = EXCLUDED.is_low_candidate,
      is_unattended           = EXCLUDED.is_unattended,
      anchor_version          = EXCLUDED.anchor_version,
      evaluated_at            = EXCLUDED.evaluated_at
  `;

  await db.$executeRaw`
    DELETE FROM features.lobby_quality_weekly_snapshots
    WHERE week_start_date < (
      date_trunc('week', (now() AT TIME ZONE 'Asia/Shanghai'))::date
      - ${WEEKLY_SNAPSHOT_RETENTION_DAYS}::int
    )
  `;
}

/**
 * Full-replacement write for qualified-v2:
 * 1. Upserts features.lobby_ranking_scores with v2 fields and clears legacy trusted_* columns.
 * 2. Deletes stale rows no longer in target_cards (no historical trusted_* carryover in v2).
 * 3. Upserts current Shanghai ISO-week snapshot in features.lobby_quality_weekly_snapshots
 *    and trims snapshots older than 180 days.
 */
export async function persistQualityV2Scores(
  db: RankingDbClient,
  scores: readonly CardQualityV2Score[],
  config: LobbyQualityV2Config = DEFAULT_LOBBY_QUALITY_V2_CONFIG
): Promise<void> {
  if (scores.length === 0) return;

  const minUsersInt = Math.max(1, Math.round(config.min_effective_users));
  const payload = JSON.stringify(
    scores.map((row) => ({
      character_id: row.characterId,
      n_c: row.rawTalkUsers,
      k_c: row.rawReturnUsers,
      cumulative_vet_evidence: row.cumulativeVetEvidence,
      n_eff: row.nEff,
      exposure_n_eff: row.exposureNEff,
      d30_raw: row.logDepthRaw,
      d30_shrunk: row.logDepthPosterior,
      r48_raw: row.returnRateRaw,
      score: row.score,
      score_sd: row.scoreSd,
      attraction_score: row.attractionScore,
      depth_score: row.depthScore,
      value_score: row.valueScore,
      below_median_prob: row.belowMedianProb,
      is_low_candidate: row.isLowCandidate,
      is_unattended: row.isUnattended,
      anchor_version: row.anchorVersion,
    }))
  );

  await db.$executeRaw`
    INSERT INTO features.lobby_ranking_scores (
      character_id, n_c, d30_raw, d30_shrunk, k_c, r48_raw, score,
      window_days, min_users, computed_at, quality_version,
      trusted_score, trusted_sample_size, trusted_at,
      n_eff, exposure_n_eff, score_sd, attraction_score, depth_score, value_score,
      below_median_prob, is_unattended, anchor_version
    )
    SELECT
      t.character_id, t.n_c, t.d30_raw, t.d30_shrunk, t.k_c, t.r48_raw, t.score,
      ${config.window_days}::int, ${minUsersInt}::int, now(), ${QUALIFIED_V2_QUALITY_VERSION}::text,
      NULL, NULL, NULL,
      t.n_eff, t.exposure_n_eff, t.score_sd, t.attraction_score, t.depth_score, t.value_score,
      t.below_median_prob, t.is_unattended, t.anchor_version
    FROM jsonb_to_recordset(${payload}::jsonb) AS t(
      character_id            uuid,
      n_c                     integer,
      k_c                     integer,
      cumulative_vet_evidence bigint,
      n_eff                   numeric,
      exposure_n_eff          numeric,
      d30_raw                 double precision,
      d30_shrunk              double precision,
      r48_raw                 double precision,
      score                   numeric,
      score_sd                numeric,
      attraction_score        numeric,
      depth_score             numeric,
      value_score             numeric,
      below_median_prob       numeric,
      is_low_candidate        boolean,
      is_unattended           boolean,
      anchor_version          text
    )
    WHERE EXISTS (SELECT 1 FROM app_core.characters c WHERE c.id = t.character_id)
    ON CONFLICT (character_id) DO UPDATE SET
      n_c                 = EXCLUDED.n_c,
      d30_raw             = EXCLUDED.d30_raw,
      d30_shrunk          = EXCLUDED.d30_shrunk,
      k_c                 = EXCLUDED.k_c,
      r48_raw             = EXCLUDED.r48_raw,
      score               = EXCLUDED.score,
      window_days         = EXCLUDED.window_days,
      min_users           = EXCLUDED.min_users,
      computed_at         = EXCLUDED.computed_at,
      quality_version     = EXCLUDED.quality_version,
      trusted_score       = NULL,
      trusted_sample_size = NULL,
      trusted_at          = NULL,
      n_eff               = EXCLUDED.n_eff,
      exposure_n_eff      = EXCLUDED.exposure_n_eff,
      score_sd            = EXCLUDED.score_sd,
      attraction_score    = EXCLUDED.attraction_score,
      depth_score         = EXCLUDED.depth_score,
      value_score         = EXCLUDED.value_score,
      below_median_prob   = EXCLUDED.below_median_prob,
      is_unattended       = EXCLUDED.is_unattended,
      anchor_version      = EXCLUDED.anchor_version
  `;

  await db.$executeRaw`
    DELETE FROM features.lobby_ranking_scores AS target
    WHERE NOT EXISTS (
      SELECT 1
      FROM jsonb_to_recordset(${payload}::jsonb) AS t(character_id uuid)
      WHERE t.character_id = target.character_id
    )
  `;

  await upsertWeeklyQualitySnapshots(db, payload);
}
