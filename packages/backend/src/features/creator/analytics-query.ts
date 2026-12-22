import { Prisma } from '@prisma/client';
import type { CreatorAnalyticsQuery } from '@miniapp/shared';

/** Reporting days are Beijing calendar days, not rolling 24-hour windows. */
export function analyticsWindow(query: CreatorAnalyticsQuery, now = new Date()) {
  const requested = query.as_of ? new Date(query.as_of) : now;
  const end = new Date(Math.min(requested.getTime(), now.getTime()));
  const day = 86_400_000;
  const today = new Date(Math.floor((end.getTime() + 8 * 3_600_000) / day) * day - 8 * 3_600_000);
  const start =
    query.period === 'all'
      ? null
      : new Date(today.getTime() - (Number.parseInt(query.period) - 1) * day);
  return { start, end, today };
}

function buildOwnedCtes(
  ownerId: string,
  end: Date,
  selected: string | null,
  includeScoped: boolean
) {
  const owned = Prisma.sql`owned AS MATERIALIZED (
    SELECT cr.character_id AS id, COALESCE(NULLIF(c.name,''),NULLIF(cr.draft->>'name',''),'未命名角色') AS name,
      cr.cover_asset_id, NULL::text AS cover_url, cr.visibility, cr.state, cr.created_at
    FROM app_core.character_creations cr JOIN app_core.characters c ON c.id=cr.character_id
    WHERE cr.owner_user_id=${ownerId}::uuid AND cr.created_at<${end}
  )`;
  if (!includeScoped) return [owned];
  return [
    owned,
    Prisma.sql`scoped AS MATERIALIZED (
      SELECT * FROM owned WHERE (${selected}::uuid IS NULL OR id=${selected}::uuid)
    )`,
  ];
}

/**
 * When period is bounded (7d/30d), push `start` into chat_history directly and guard the
 * rare "first succeeded before start, retried inside window" edge case via an indexed
 * NOT EXISTS seek on (session_id, turn_index, revision DESC).
 */
function buildTurnCtes(ownerId: string, start: Date | null, end: Date) {
  const lowerBound =
    start === null
      ? Prisma.empty
      : Prisma.sql`AND h.created_at>=${start}::timestamptz
        AND NOT EXISTS (
          SELECT 1 FROM experience.chat_history p
          WHERE p.session_id=h.session_id AND p.turn_index=h.turn_index
            AND p.character_id=h.character_id AND p.user_id=h.user_id
            AND p.status='success' AND p.revision IS NOT NULL
            AND p.created_at<${start}::timestamptz
        )`;
  return [
    Prisma.sql`logical_turns AS (
      SELECT h.character_id, h.user_id, h.session_id, h.turn_index, min(h.created_at) AS occurred_at
      FROM experience.chat_history h JOIN scoped o ON o.id=h.character_id
      JOIN experience.chat_sessions s ON s.id=h.session_id
      WHERE h.user_id<>${ownerId}::uuid AND h.status='success' AND h.session_id IS NOT NULL
        AND h.created_at<${end} ${lowerBound}
        AND h.turn_index>COALESCE(s.branch_inherited_turns,0) AND h.revision IS NOT NULL
      GROUP BY h.character_id,h.user_id,h.session_id,h.turn_index
    )`,
    Prisma.sql`period_turns AS MATERIALIZED (
      SELECT * FROM logical_turns
    )`,
    Prisma.sql`player_card AS MATERIALIZED (
      SELECT character_id,user_id,count(*) AS rounds,count(DISTINCT (occurred_at AT TIME ZONE 'Asia/Shanghai')::date) AS days
      FROM period_turns GROUP BY character_id,user_id
    )`,
  ];
}

function buildRewardCtes(ownerId: string, selected: string | null, start: Date | null, end: Date) {
  const creditWindow =
    start === null
      ? Prisma.sql`AND r.created_at<${end}`
      : Prisma.sql`AND r.created_at>=${start}::timestamptz AND r.created_at<${end}`;
  const reversalWindow =
    start === null
      ? Prisma.sql`AND r.reversed_at<${end}`
      : Prisma.sql`AND r.reversed_at>=${start}::timestamptz AND r.reversed_at<${end}`;
  const bountyWindow =
    start === null
      ? Prisma.sql`AND a.created_at<${end}`
      : Prisma.sql`AND a.created_at>=${start}::timestamptz AND a.created_at<${end}`;
  return [
    Prisma.sql`period_rewards AS MATERIALIZED (
      SELECT r.charge_key::text||':credit' AS id,r.character_id,COALESCE(o.name,'已删除角色') AS name,
        r.credited_amount AS amount,r.created_at AS occurred_at,'credit'::text AS kind
      FROM billing.character_creator_rewards r LEFT JOIN owned o ON o.id=r.character_id
      WHERE r.creator_user_id=${ownerId}::uuid AND r.payer_user_id<>${ownerId}::uuid AND r.credited_amount>0
        AND (${selected}::uuid IS NULL OR r.character_id=${selected}::uuid) ${creditWindow}
      UNION ALL
      SELECT r.charge_key::text||':reversal',r.character_id,COALESCE(o.name,'已删除角色'),
        -r.reversal_recovered_amount,r.reversed_at,'reversal'::text
      FROM billing.character_creator_rewards r LEFT JOIN owned o ON o.id=r.character_id
      WHERE r.creator_user_id=${ownerId}::uuid AND r.payer_user_id<>${ownerId}::uuid AND r.reversal_recovered_amount>0 AND r.reversed_at IS NOT NULL
        AND (${selected}::uuid IS NULL OR r.character_id=${selected}::uuid) ${reversalWindow}
      UNION ALL
      SELECT a.ledger_id::text||':bounty',a.character_id,COALESCE(o.name,'已删除角色'),
        a.award_credits,a.created_at,'bounty'::text
      FROM billing.wish_bounty_awards a LEFT JOIN owned o ON o.id=a.character_id
      WHERE a.creator_user_id=${ownerId}::uuid
        AND (${selected}::uuid IS NULL OR a.character_id=${selected}::uuid) ${bountyWindow}
      UNION ALL
      -- 续章 15%：记在续章卡上（不属于自己的作品），只在看全部作品时计入总收益。
      SELECT r.charge_key::text||':share',r.character_id,COALESCE(c.name,'续章'),
        r.credited_amount,r.created_at,'share'::text
      FROM billing.continuation_share_rewards r LEFT JOIN app_core.characters c ON c.id=r.character_id
      WHERE r.sharer_user_id=${ownerId}::uuid AND r.payer_user_id<>${ownerId}::uuid AND r.credited_amount>0
        AND ${selected}::uuid IS NULL ${creditWindow}
      UNION ALL
      SELECT r.charge_key::text||':share_reversal',r.character_id,COALESCE(c.name,'续章'),
        -r.reversal_recovered_amount,r.reversed_at,'share_reversal'::text
      FROM billing.continuation_share_rewards r LEFT JOIN app_core.characters c ON c.id=r.character_id
      WHERE r.sharer_user_id=${ownerId}::uuid AND r.payer_user_id<>${ownerId}::uuid
        AND r.reversal_recovered_amount>0 AND r.reversed_at IS NOT NULL
        AND ${selected}::uuid IS NULL ${reversalWindow}
    )`,
  ];
}

function buildFeedbackCte(ownerId: string, start: Date | null, end: Date) {
  return Prisma.sql`feedback_rows AS MATERIALIZED (
    SELECT f.id,f.character_id,o.name,f.user_id,f.body,f.created_at
    FROM features.character_comments f JOIN scoped o ON o.id=f.character_id
    WHERE f.deleted_at IS NULL AND f.user_id<>${ownerId}::uuid
      AND (${start}::timestamptz IS NULL OR f.created_at>=${start}::timestamptz) AND f.created_at<${end}
  )`;
}

function buildWorkStatsCte() {
  return Prisma.sql`work_stats AS (
    SELECT o.*,COALESCE(u.players,0) AS players,COALESCE(u.rounds,0) AS rounds,COALESCE(r.earned,0) AS earned
    FROM scoped o
    LEFT JOIN (SELECT character_id,count(*) AS players,sum(rounds) AS rounds FROM player_card GROUP BY character_id) u ON u.character_id=o.id
    LEFT JOIN (SELECT character_id,sum(amount) AS earned FROM period_rewards GROUP BY character_id) r ON r.character_id=o.id
  )`;
}

function buildOrderSql(sort: CreatorAnalyticsQuery['sort']) {
  if (sort === 'newest') return Prisma.sql`created_at DESC, id DESC`;
  if (sort === 'earned') return Prisma.sql`earned DESC, created_at DESC, id DESC`;
  return Prisma.sql`players DESC, created_at DESC, id DESC`;
}

/** Owned facts only. Never count copied branch context or a regeneration as a new logical turn. */
export function buildCreatorAnalyticsQuery(
  ownerId: string,
  query: CreatorAnalyticsQuery,
  now = new Date()
) {
  const { start, end, today } = analyticsWindow(query, now);
  const selected = query.character_id ?? null;
  const section = query.section;
  const page = section === 'overview' ? 1 : query.page;
  const size = section === 'overview' ? 3 : query.page_size;
  const offset = (page - 1) * size;
  const order = buildOrderSql(query.sort);
  const arrays = (sql: Prisma.Sql) =>
    Prisma.sql`COALESCE((SELECT jsonb_agg(to_jsonb(x)) FROM (${sql}) x), '[]'::jsonb)`;

  const works = Prisma.sql`SELECT jsonb_build_object('players', players, 'rounds', rounds, 'earned', earned) AS stats,
    id, name, cover_asset_id, NULL::text AS cover_url, visibility, state, created_at FROM work_stats ORDER BY ${order} LIMIT ${size} OFFSET ${offset}`;
  const rewards = Prisma.sql`SELECT id, character_id, name, amount, occurred_at, kind FROM period_rewards ORDER BY occurred_at DESC, id DESC LIMIT ${size} OFFSET ${offset}`;
  const feedback = Prisma.sql`SELECT id, character_id, name, user_id, body, created_at FROM feedback_rows ORDER BY created_at DESC, id DESC LIMIT ${size} OFFSET ${offset}`;
  const characters = Prisma.sql`SELECT * FROM owned ORDER BY created_at DESC, id DESC LIMIT ${size} OFFSET ${offset}`;

  const ctes = buildOwnedCtes(
    ownerId,
    end,
    selected,
    section !== 'rewards' && section !== 'characters'
  );
  if (section === 'overview' || section === 'works') {
    ctes.push(...buildTurnCtes(ownerId, start, end));
    ctes.push(...buildRewardCtes(ownerId, selected, start, end));
    ctes.push(buildWorkStatsCte());
  } else if (section === 'rewards') {
    ctes.push(...buildRewardCtes(ownerId, selected, start, end));
  }
  if (section === 'overview' || section === 'feedback') {
    ctes.push(buildFeedbackCte(ownerId, start, end));
  }

  let result: Prisma.Sql;
  if (section === 'overview') {
    result = Prisma.sql`jsonb_build_object(
      'section', 'overview', 'as_of', ${end.toISOString()}::text,
      'card_count', (SELECT count(*) FROM owned),
      'selected', (SELECT to_jsonb(o) FROM owned o WHERE o.id=${selected}::uuid),
      'summary', jsonb_build_object(
        'players', (SELECT count(DISTINCT user_id) FROM player_card),
        'rounds', (SELECT count(*) FROM period_turns),
        'deepPlayers', (SELECT count(DISTINCT user_id) FROM player_card WHERE rounds>=10),
        'returningPlayers', (SELECT count(DISTINCT user_id) FROM player_card WHERE days>=2),
        'earned', COALESCE((SELECT sum(amount) FROM period_rewards),0),
        'todayEarned', COALESCE((SELECT sum(amount) FROM period_rewards WHERE occurred_at>=${today} AND occurred_at<${end}),0),
        'likes', (SELECT count(*) FROM features.character_likes l JOIN scoped o ON o.id=l.character_id WHERE l.user_id<>${ownerId}::uuid)
          +(SELECT count(*) FROM experience.chat_message_likes l JOIN experience.chat_sessions s ON s.id=l.session_id JOIN scoped o ON o.id=s.character_id WHERE s.user_id<>${ownerId}::uuid),
        'favorites', (SELECT count(*) FROM features.character_favorites f JOIN scoped o ON o.id=f.character_id WHERE f.user_id<>${ownerId}::uuid),
        'comments', (SELECT count(*) FROM feedback_rows)
      ),
      'works', ${arrays(works)}, 'works_total', (SELECT count(*) FROM scoped),
      'rewards', ${arrays(rewards)}, 'rewards_total', (SELECT count(*) FROM period_rewards),
      'feedback', ${arrays(feedback)}, 'feedback_total', (SELECT count(*) FROM feedback_rows)
    )`;
  } else {
    const source =
      section === 'works'
        ? works
        : section === 'rewards'
          ? rewards
          : section === 'feedback'
            ? feedback
            : characters;
    const total =
      section === 'works'
        ? Prisma.sql`SELECT count(*) FROM scoped`
        : section === 'rewards'
          ? Prisma.sql`SELECT count(*) FROM period_rewards`
          : section === 'feedback'
            ? Prisma.sql`SELECT count(*) FROM feedback_rows`
            : Prisma.sql`SELECT count(*) FROM owned`;
    result = Prisma.sql`jsonb_build_object('section', ${section}::text, 'as_of', ${end.toISOString()}::text,
      'page', ${page}::integer, 'page_size', ${size}::integer, 'total', (${total}), 'items', ${arrays(source)})`;
  }
  return Prisma.sql`WITH ${Prisma.join(ctes, ', ')} SELECT (${selected}::uuid IS NULL OR EXISTS(SELECT 1 FROM owned WHERE id=${selected}::uuid)) AS allowed, ${result} AS data`;
}
