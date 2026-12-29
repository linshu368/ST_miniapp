import { Prisma } from '@prisma/client';
import { DEFAULT_LOBBY_QUALITY_V2_CONFIG, type LobbyQualityV2Config } from '@miniapp/shared';
import type { RankingDbClient } from './ranking-stats.js';
import type { RawCardQualityV2Stats } from './quality-score-v2.js';

export { persistQualityV2Scores } from './quality-persist-v2.js';

interface RawQualityV2Row {
  character_id: string;
  raw_talk_users: bigint | number;
  raw_return_users: bigint | number;
  cumulative_vet_evidence: bigint | number;
  exp_n: number;
  exp_k: number;
  room_n: number;
  room_k: number;
  talk_n: number;
  survive5_k: number;
  deep20_k: number;
  log_depth_k: number;
  ret_n: number;
  ret_k: number;
  fav_k: number;
  stardust_k: number;
  talker_comp_sum: number;
  talker_comp_sq_sum: number;
}

function buildVeteranHistoryCtes(config: LobbyQualityV2Config): Prisma.Sql {
  return Prisma.sql`
    bounds AS (
      SELECT
        now() AS now_at,
        now() - (${config.window_days}::int * interval '1 day') AS start_at,
        now() - (${config.return_observation_days}::int * interval '1 day') AS ret_cutoff_at
    ),
    card_versions AS (
      SELECT character_id, MAX(created_at) AS latest_public_version_at
      FROM app_core.character_versions
      WHERE audience = 'published'
      GROUP BY character_id
      HAVING COUNT(*) > 1
    ),
    history AS MATERIALIZED (
      SELECT
        h.id,
        h.character_id,
        h.user_id,
        h.session_id,
        h.turn_index,
        h.created_at,
        CASE
          WHEN h.status = 'success'
            AND h.user_input ~ '[^[:space:]]'
            AND h.assistant_reply ~ '[^[:space:]]'
          THEN GREATEST(h.created_at, COALESCE(uc.settled_at, h.created_at))
        END AS effective_at,
        (COALESCE(uc.charged_credits, 0) > 0) AS is_charged
      FROM experience.chat_history h
      LEFT JOIN experience.chat_sessions s ON s.id = h.session_id
      LEFT JOIN billing.usage_charges uc ON uc.id = h.llm_charge_id
      LEFT JOIN app_core.character_creations cr ON cr.character_id = h.character_id
      LEFT JOIN app_core.characters c ON c.id = h.character_id
      WHERE COALESCE(s.creator_test, false) = false
        AND NOT EXISTS (
          SELECT 1 FROM experience.continuation_seed_sessions seed WHERE seed.session_id = h.session_id
        )
        AND COALESCE(c.is_test, false) = false
        AND (cr.owner_user_id IS NULL OR cr.owner_user_id <> h.user_id)
        AND (
          h.session_id IS NULL
          OR h.turn_index IS NULL
          OR h.turn_index > COALESCE(s.branch_inherited_turns, 0)
        )
    ),
    effective_turns AS MATERIALIZED (
      SELECT
        user_id,
        character_id,
        MIN(created_at) AS turn_created_at,
        MIN(effective_at) AS effective_at,
        BOOL_OR(is_charged) AS turn_charged
      FROM history
      WHERE effective_at IS NOT NULL
      GROUP BY user_id, character_id, session_id, turn_index,
        CASE WHEN session_id IS NULL OR turn_index IS NULL THEN id END
    ),
    ordered_user_turns AS (
      SELECT
        user_id,
        effective_at,
        ROW_NUMBER() OVER (PARTITION BY user_id ORDER BY effective_at) AS effective_turn_no
      FROM effective_turns
    ),
    vet_milestones AS MATERIALIZED (
      SELECT
        user_id,
        MIN(effective_at) AS first_effective_at,
        MAX(effective_at) FILTER (WHERE effective_turn_no = 10) AS tenth_effective_at
      FROM ordered_user_turns
      WHERE effective_turn_no <= 10
      GROUP BY user_id
    ),
    card_first_chat AS (
      SELECT character_id, user_id, MIN(created_at) AS first_chat_at
      FROM history
      WHERE character_id IS NOT NULL
      GROUP BY character_id, user_id
    ),
    vet_chat_pairs AS MATERIALIZED (
      SELECT fc.character_id, fc.user_id, fc.first_chat_at
      FROM card_first_chat fc
      JOIN vet_milestones m ON m.user_id = fc.user_id
      WHERE m.tenth_effective_at IS NOT NULL
        AND fc.first_chat_at >= m.first_effective_at + interval '24 hours'
        AND fc.first_chat_at > m.tenth_effective_at
    )`;
}

function buildTalkerFeatureCtes(config: LobbyQualityV2Config): Prisma.Sql {
  return Prisma.sql`
    vet_all_time_turns AS (
      SELECT et.character_id, COUNT(*)::bigint AS total_vet_turns
      FROM effective_turns et
      JOIN vet_chat_pairs vc ON vc.character_id = et.character_id AND vc.user_id = et.user_id
      GROUP BY et.character_id
    ),
    talker_win_bounds AS MATERIALIZED (
      SELECT
        et.character_id,
        et.user_id,
        vc.first_chat_at,
        MIN(et.turn_created_at) AS first_win_at,
        MAX(et.turn_created_at) AS last_win_at,
        COUNT(*)::int AS turns,
        COUNT(*) FILTER (WHERE et.turn_charged)::int AS charged_turns
      FROM effective_turns et
      JOIN vet_chat_pairs vc ON vc.character_id = et.character_id AND vc.user_id = et.user_id
      CROSS JOIN bounds b
      WHERE et.turn_created_at >= b.start_at
      GROUP BY et.character_id, et.user_id, vc.first_chat_at
    ),
    talker_return_days AS (
      SELECT
        tw.character_id,
        tw.user_id,
        COUNT(DISTINCT (et.turn_created_at AT TIME ZONE 'Asia/Shanghai')::date)::int AS ret_days
      FROM talker_win_bounds tw
      JOIN effective_turns et
        ON et.character_id = tw.character_id
       AND et.user_id = tw.user_id
       AND et.turn_created_at >= tw.first_win_at
       AND et.turn_created_at <= tw.first_win_at + (${config.return_observation_days}::int * interval '1 day')
      GROUP BY tw.character_id, tw.user_id
    ),
    talker_features AS MATERIALIZED (
      SELECT
        tw.character_id,
        tw.user_id,
        (
          power(
            0.5::double precision,
            GREATEST(0::double precision, EXTRACT(EPOCH FROM (b.now_at - tw.first_win_at))::double precision)
              / (${config.half_life_days}::double precision * 86400.0)
          ) * CASE
            WHEN pv.latest_public_version_at IS NOT NULL AND tw.last_win_at < pv.latest_public_version_at
            THEN ${config.prior_version_weight}::double precision
            ELSE 1.0::double precision
          END
        ) AS w,
        CASE WHEN tw.turns >= 5 THEN 1.0::double precision ELSE 0.0::double precision END AS y_s5,
        CASE WHEN tw.turns >= 20 THEN 1.0::double precision ELSE 0.0::double precision END AS y_d20,
        (
          ln(1.0::double precision + LEAST(tw.turns, ${config.log_turn_cap}::int)::double precision)
          / ln(1.0::double precision + ${config.log_turn_cap}::double precision)
        ) AS y_logd,
        (tw.first_chat_at >= b.start_at AND tw.first_win_at <= b.ret_cutoff_at) AS ret_ok,
        CASE WHEN COALESCE(rd.ret_days, 1) >= 2 THEN 1.0::double precision ELSE 0.0::double precision END AS y_ret,
        CASE WHEN fav.user_id IS NOT NULL THEN 1.0::double precision ELSE 0.0::double precision END AS y_fav,
        CASE
          WHEN tw.charged_turns >= ${config.stardust_min_charged_turns}::int
          THEN 1.0::double precision
          ELSE 0.0::double precision
        END AS y_pay
      FROM talker_win_bounds tw
      CROSS JOIN bounds b
      LEFT JOIN card_versions pv ON pv.character_id = tw.character_id
      LEFT JOIN talker_return_days rd ON rd.character_id = tw.character_id AND rd.user_id = tw.user_id
      LEFT JOIN features.character_favorites fav
        ON fav.character_id = tw.character_id AND fav.user_id = tw.user_id
    )`;
}

function buildTalkerRollupCtes(config: LobbyQualityV2Config): Prisma.Sql {
  const { anchors } = config;
  const wS5 = 100 * config.depth_weight * 0.25;
  const wD20 = 100 * config.depth_weight * 0.25;
  const wLogd = 100 * config.depth_weight * 0.2;
  const wRet = 100 * config.depth_weight * 0.3;
  const wFav = 100 * config.value_weight * 0.5;
  const wPay = 100 * config.value_weight * 0.5;
  const retFallback = 0.5 * (anchors.return_7d.low + anchors.return_7d.high);

  return Prisma.sql`
    ret_prior AS (
      SELECT COALESCE(
        SUM(w * y_ret) / NULLIF(SUM(w), 0),
        ${retFallback}::double precision
      ) AS p_ret
      FROM talker_features
      WHERE ret_ok
    ),
    talker_scored AS (
      SELECT
        tf.*,
        (
          ${wS5}::double precision * LEAST(1.0::double precision, GREATEST(0.0::double precision,
            (tf.y_s5 - ${anchors.survive_5.low}::double precision)
              / (${anchors.survive_5.high - anchors.survive_5.low}::double precision)))
          + ${wD20}::double precision * LEAST(1.0::double precision, GREATEST(0.0::double precision,
            (tf.y_d20 - ${anchors.deep_20.low}::double precision)
              / (${anchors.deep_20.high - anchors.deep_20.low}::double precision)))
          + ${wLogd}::double precision * LEAST(1.0::double precision, GREATEST(0.0::double precision,
            (tf.y_logd - ${anchors.log_depth.low}::double precision)
              / (${anchors.log_depth.high - anchors.log_depth.low}::double precision)))
          + ${wRet}::double precision * LEAST(1.0::double precision, GREATEST(0.0::double precision,
            ((CASE WHEN tf.ret_ok THEN tf.y_ret ELSE rp.p_ret END) - ${anchors.return_7d.low}::double precision)
              / (${anchors.return_7d.high - anchors.return_7d.low}::double precision)))
          + ${wFav}::double precision * LEAST(1.0::double precision, GREATEST(0.0::double precision,
            (tf.y_fav - ${anchors.favorite.low}::double precision)
              / (${anchors.favorite.high - anchors.favorite.low}::double precision)))
          + ${wPay}::double precision * LEAST(1.0::double precision, GREATEST(0.0::double precision,
            (tf.y_pay - ${anchors.stardust.low}::double precision)
              / (${anchors.stardust.high - anchors.stardust.low}::double precision)))
        ) AS x_comp
      FROM talker_features tf
      CROSS JOIN ret_prior rp
    ),
    talker_by_card AS (
      SELECT
        character_id,
        COUNT(*)::bigint AS raw_talk_users,
        COUNT(*) FILTER (WHERE ret_ok)::bigint AS raw_return_users,
        SUM(w)::double precision AS talk_n,
        SUM(w * y_s5)::double precision AS survive5_k,
        SUM(w * y_d20)::double precision AS deep20_k,
        SUM(w * y_logd)::double precision AS log_depth_k,
        COALESCE(SUM(w) FILTER (WHERE ret_ok), 0)::double precision AS ret_n,
        COALESCE(SUM(w * y_ret) FILTER (WHERE ret_ok), 0)::double precision AS ret_k,
        SUM(w * y_fav)::double precision AS fav_k,
        SUM(w * y_pay)::double precision AS stardust_k,
        SUM(w * x_comp)::double precision AS talker_comp_sum,
        SUM(w * x_comp * x_comp)::double precision AS talker_comp_sq_sum
      FROM talker_scored
      GROUP BY character_id
    )`;
}

function buildExposureCtes(config: LobbyQualityV2Config): Prisma.Sql {
  return Prisma.sql`
    vet_exposures AS (
      SELECT
        e.character_id,
        e.user_id,
        e.last_seen_at,
        (e.last_seen_at >= b.start_at) AS in_window,
        (
          power(
            0.5::double precision,
            GREATEST(0::double precision, EXTRACT(EPOCH FROM (b.now_at - e.last_seen_at))::double precision)
              / (${config.half_life_days}::double precision * 86400.0)
          ) * CASE
            WHEN pv.latest_public_version_at IS NOT NULL AND e.last_seen_at < pv.latest_public_version_at
            THEN ${config.prior_version_weight}::double precision
            ELSE 1.0::double precision
          END
        ) AS w,
        EXISTS (
          SELECT 1 FROM talker_win_bounds tw
          WHERE tw.character_id = e.character_id AND tw.user_id = e.user_id
        ) AS opened
      FROM features.lobby_exposures e
      JOIN app_core.characters c ON c.id = e.character_id AND NOT c.is_test
      LEFT JOIN app_core.character_creations cr ON cr.character_id = e.character_id
      LEFT JOIN card_first_chat fc ON fc.character_id = e.character_id AND fc.user_id = e.user_id
      LEFT JOIN card_versions pv ON pv.character_id = e.character_id
      JOIN vet_milestones m ON m.user_id = e.user_id
      CROSS JOIN bounds b
      WHERE (cr.owner_user_id IS NULL OR cr.owner_user_id <> e.user_id)
        AND m.tenth_effective_at IS NOT NULL
        AND LEAST(e.last_seen_at, COALESCE(fc.first_chat_at, e.last_seen_at))
            >= m.first_effective_at + interval '24 hours'
        AND LEAST(e.last_seen_at, COALESCE(fc.first_chat_at, e.last_seen_at))
            > m.tenth_effective_at
    ),
    exposures_by_card AS (
      SELECT
        character_id,
        COUNT(*)::bigint AS all_time_vet_exposures,
        COALESCE(SUM(w) FILTER (WHERE in_window), 0)::double precision AS exp_n,
        COALESCE(SUM(w) FILTER (WHERE in_window AND opened), 0)::double precision AS exp_k
      FROM vet_exposures
      GROUP BY character_id
    )`;
}

function buildRoomAndTargetCtes(config: LobbyQualityV2Config): Prisma.Sql {
  return Prisma.sql`
    room_raw AS (
      SELECT s.character_id, s.user_id, s.created_at AS touched_at
      FROM experience.chat_sessions s
      JOIN app_core.characters c ON c.id = s.character_id AND NOT c.is_test
      LEFT JOIN app_core.character_creations cr ON cr.character_id = s.character_id
      WHERE s.character_id IS NOT NULL
        AND s.user_id IS NOT NULL
        AND NOT s.creator_test
        AND NOT EXISTS (SELECT 1 FROM experience.continuation_seed_sessions seed WHERE seed.session_id = s.id)
        AND (cr.owner_user_id IS NULL OR cr.owner_user_id <> s.user_id)
      UNION ALL
      SELECT h.character_id, h.user_id, h.created_at AS touched_at
      FROM history h
      WHERE h.character_id IS NOT NULL
    ),
    room_pairs AS (
      SELECT
        r.character_id,
        r.user_id,
        MIN(r.touched_at) AS first_room_at,
        MIN(r.touched_at) FILTER (WHERE r.touched_at >= b.start_at) AS win_first_room_at,
        MAX(r.touched_at) FILTER (WHERE r.touched_at >= b.start_at) AS win_last_room_at
      FROM room_raw r
      CROSS JOIN bounds b
      GROUP BY r.character_id, r.user_id
    ),
    vet_rooms AS (
      SELECT
        rp.character_id,
        rp.user_id,
        (rp.win_first_room_at IS NOT NULL) AS in_window,
        CASE
          WHEN rp.win_first_room_at IS NOT NULL THEN
            power(
              0.5::double precision,
              GREATEST(0::double precision, EXTRACT(EPOCH FROM (b.now_at - rp.win_first_room_at))::double precision)
                / (${config.half_life_days}::double precision * 86400.0)
            ) * CASE
              WHEN pv.latest_public_version_at IS NOT NULL AND rp.win_last_room_at < pv.latest_public_version_at
              THEN ${config.prior_version_weight}::double precision
              ELSE 1.0::double precision
            END
          ELSE 0::double precision
        END AS w,
        EXISTS (
          SELECT 1 FROM talker_win_bounds tw
          WHERE tw.character_id = rp.character_id AND tw.user_id = rp.user_id
        ) AS opened
      FROM room_pairs rp
      JOIN vet_milestones m ON m.user_id = rp.user_id
      LEFT JOIN card_versions pv ON pv.character_id = rp.character_id
      CROSS JOIN bounds b
      WHERE m.tenth_effective_at IS NOT NULL
        AND rp.first_room_at >= m.first_effective_at + interval '24 hours'
        AND rp.first_room_at > m.tenth_effective_at
    ),
    rooms_by_card AS (
      SELECT
        character_id,
        COUNT(*)::bigint AS all_time_vet_rooms,
        COALESCE(SUM(w) FILTER (WHERE in_window), 0)::double precision AS room_n,
        COALESCE(SUM(w) FILTER (WHERE in_window AND opened), 0)::double precision AS room_k
      FROM vet_rooms
      GROUP BY character_id
    ),
    target_cards AS (
      SELECT c.id AS character_id
      FROM app_core.characters c
      WHERE NOT c.is_test AND app_core.can_discover_character(c.id)
      UNION
      SELECT DISTINCT h.character_id
      FROM history h
      CROSS JOIN bounds b
      WHERE h.character_id IS NOT NULL AND h.created_at >= b.start_at
      UNION
      SELECT DISTINCT rp.character_id
      FROM room_pairs rp
      WHERE rp.win_first_room_at IS NOT NULL
      UNION
      SELECT DISTINCT e.character_id
      FROM features.lobby_exposures e
      JOIN app_core.characters c ON c.id = e.character_id AND NOT c.is_test
      CROSS JOIN bounds b
      WHERE e.last_seen_at >= b.start_at
    )`;
}

export async function computeRawCardQualityV2Stats(
  db: RankingDbClient,
  config: LobbyQualityV2Config = DEFAULT_LOBBY_QUALITY_V2_CONFIG
): Promise<RawCardQualityV2Stats[]> {
  const rows = await db.$queryRaw<RawQualityV2Row[]>`
    WITH
    ${buildVeteranHistoryCtes(config)},
    ${buildTalkerFeatureCtes(config)},
    ${buildTalkerRollupCtes(config)},
    ${buildExposureCtes(config)},
    ${buildRoomAndTargetCtes(config)}
    SELECT
      tc.character_id,
      COALESCE(t.raw_talk_users, 0)::bigint AS raw_talk_users,
      COALESCE(t.raw_return_users, 0)::bigint AS raw_return_users,
      (
        COALESCE(ex.all_time_vet_exposures, 0)
        + COALESCE(rm.all_time_vet_rooms, 0)
        + COALESCE(vt.total_vet_turns, 0)
      )::bigint AS cumulative_vet_evidence,
      COALESCE(ex.exp_n, 0)::double precision AS exp_n,
      COALESCE(ex.exp_k, 0)::double precision AS exp_k,
      COALESCE(rm.room_n, 0)::double precision AS room_n,
      COALESCE(rm.room_k, 0)::double precision AS room_k,
      COALESCE(t.talk_n, 0)::double precision AS talk_n,
      COALESCE(t.survive5_k, 0)::double precision AS survive5_k,
      COALESCE(t.deep20_k, 0)::double precision AS deep20_k,
      COALESCE(t.log_depth_k, 0)::double precision AS log_depth_k,
      COALESCE(t.ret_n, 0)::double precision AS ret_n,
      COALESCE(t.ret_k, 0)::double precision AS ret_k,
      COALESCE(t.fav_k, 0)::double precision AS fav_k,
      COALESCE(t.stardust_k, 0)::double precision AS stardust_k,
      COALESCE(t.talker_comp_sum, 0)::double precision AS talker_comp_sum,
      COALESCE(t.talker_comp_sq_sum, 0)::double precision AS talker_comp_sq_sum
    FROM target_cards tc
    LEFT JOIN talker_by_card t ON t.character_id = tc.character_id
    LEFT JOIN exposures_by_card ex ON ex.character_id = tc.character_id
    LEFT JOIN rooms_by_card rm ON rm.character_id = tc.character_id
    LEFT JOIN vet_all_time_turns vt ON vt.character_id = tc.character_id
  `;

  return rows.map((row) => ({
    characterId: row.character_id,
    rawTalkUsers: Number(row.raw_talk_users),
    rawReturnUsers: Number(row.raw_return_users),
    cumulativeVetEvidence: Number(row.cumulative_vet_evidence),
    expN: Number(row.exp_n),
    expK: Number(row.exp_k),
    roomN: Number(row.room_n),
    roomK: Number(row.room_k),
    talkN: Number(row.talk_n),
    survive5K: Number(row.survive5_k),
    deep20K: Number(row.deep20_k),
    logDepthK: Number(row.log_depth_k),
    retN: Number(row.ret_n),
    retK: Number(row.ret_k),
    favK: Number(row.fav_k),
    stardustK: Number(row.stardust_k),
    talkerCompositeSum: Number(row.talker_comp_sum),
    talkerCompositeSqSum: Number(row.talker_comp_sq_sum),
  }));
}
