/**
 * 年终回顾的读写。features.year_review_snapshots 只有这里写；只取计数和日期，
 * 不读角色名、卡名，也不把任何对话内容带出数据库。
 */
import { Prisma } from '@prisma/client';
import { queryRestShapedRows } from '../../lib/db.js';
import { USER_MARK_KEYS } from '../../infrastructure/repositories/UserMarksRepository.js';

/** 聊过这么多轮以上，或付费过，才有年终回顾 */
const MIN_ROUNDS_EXCLUSIVE = 100;

export interface YearReviewRow {
  joined_rank: number | null;
  first_chat_date: string | null;
  total_chars: number | null;
  character_count: number | null;
  favorite_rounds: number | null;
  memory_count: number | null;
  shown: boolean;
}

const ELIGIBLE = Prisma.sql`(w.first_paid_at is not null or coalesce(c.total_round, 0) > ${MIN_ROUNDS_EXCLUSIVE})`;

/** 没有资格返回 null；有资格但还没算出数字时各计数为 null。 */
export async function readYearReviewRow(
  userId: string,
  signal: AbortSignal
): Promise<YearReviewRow | null> {
  const rows = await queryRestShapedRows<YearReviewRow>(
    Prisma.sql`
      select s.joined_rank, s.first_chat_date, s.total_chars, s.character_count,
             s.favorite_rounds, s.memory_count, (m.user_id is not null) as shown
      from app_core.users u
      left join experience.user_chat_stats c on c.user_id = u.id
      left join billing.user_wallets w on w.user_id = u.id
      left join features.year_review_snapshots s on s.user_id = u.id
      left join features.user_marks m
        on m.user_id = u.id and m.mark_key = ${USER_MARK_KEYS.yearReview2026Shown}
      where u.id = ${userId}::uuid and ${ELIGIBLE}`,
    signal
  );
  return rows[0] ?? null;
}

/**
 * 还没按当前截止时间算过的人。everyone=false 时只看验收账号；
 * 验收账号提前算出的数字，过了截止时刻会再算一次。
 */
export async function listYearReviewPending(
  input: {
    cutoffAt: string;
    everyone: boolean;
    previewUserIds: readonly string[];
    limit: number;
  },
  signal: AbortSignal
): Promise<string[]> {
  const rows = await queryRestShapedRows<{ id: string }>(
    Prisma.sql`
      select u.id
      from app_core.users u
      left join experience.user_chat_stats c on c.user_id = u.id
      left join billing.user_wallets w on w.user_id = u.id
      left join features.year_review_snapshots s on s.user_id = u.id
      where ${ELIGIBLE}
        and (${input.everyone}::boolean or u.id = any(${[...input.previewUserIds]}::uuid[]))
        and (s.user_id is null or s.cutoff_at <> ${input.cutoffAt}::timestamptz
             or (now() >= ${input.cutoffAt}::timestamptz and s.built_at < ${input.cutoffAt}::timestamptz))
      order by u.id
      limit ${input.limit}`,
    signal
  );
  return rows.map((row) => row.id);
}

/**
 * 算一个人的数字并写入。不计：用户删掉的对话、作者试聊、接手续章带来的别人的进度、失败的轮次；
 * 同一轮重新生成只算一轮。聊得最多的账号冷读要十几秒，只能在后台跑。
 */
export async function buildYearReviewSnapshot(
  userId: string,
  cutoffAt: string,
  signal: AbortSignal
): Promise<void> {
  await queryRestShapedRows<{ user_id: string }>(
    Prisma.sql`
      insert into features.year_review_snapshots
        (user_id, cutoff_at, joined_rank, first_chat_date, total_chars,
         character_count, favorite_rounds, memory_count, built_at)
      select u.id, ${cutoffAt}::timestamptz,
        (select count(*) from app_core.users o where o.created_at <= u.created_at)::int,
        t.first_date, t.chars, t.characters, t.rounds, m.items, now()
      from app_core.users u
      cross join lateral (
        select min(p.first_date) as first_date, coalesce(sum(p.chars), 0)::bigint as chars,
               count(*)::int as characters, coalesce(max(p.rounds), 0)::int as rounds
        from (
          select h.character_id,
                 min((h.created_at at time zone 'Asia/Shanghai')::date) as first_date,
                 sum(char_length(coalesce(h.user_input, '')) + char_length(coalesce(h.assistant_reply, ''))) as chars,
                 count(distinct (h.session_id, h.turn_index)) as rounds
          from experience.chat_sessions s
          join experience.chat_history h on h.session_id = s.id
          where s.user_id = u.id and s.deleted_at is null and not s.creator_test
            and not exists (
              select 1 from experience.continuation_seed_sessions x where x.session_id = s.id)
            and h.status = 'success' and h.character_id is not null
            and h.created_at < ${cutoffAt}::timestamptz
          group by h.character_id
        ) p
      ) t
      cross join lateral (
        select coalesce(sum(
                 jsonb_array_length(coalesce(l.memory_snapshot -> 'milestones', '[]'::jsonb))
                 + jsonb_array_length(coalesce(l.memory_snapshot -> 'records', '[]'::jsonb))), 0)::int as items
        from experience.chat_sessions s
        cross join lateral (
          select ms.memory_snapshot
          from experience.chat_memory_snapshots ms
          where ms.session_id = s.id and ms.created_at < ${cutoffAt}::timestamptz
          order by ms.anchor_turn_index desc, ms.created_at desc
          limit 1
        ) l
        where s.user_id = u.id and s.deleted_at is null and not s.creator_test
          and not exists (
            select 1 from experience.continuation_seed_sessions x where x.session_id = s.id)
      ) m
      where u.id = ${userId}::uuid
      on conflict (user_id) do update set
        cutoff_at = excluded.cutoff_at, joined_rank = excluded.joined_rank,
        first_chat_date = excluded.first_chat_date, total_chars = excluded.total_chars,
        character_count = excluded.character_count, favorite_rounds = excluded.favorite_rounds,
        memory_count = excluded.memory_count, built_at = excluded.built_at
      returning user_id`,
    signal
  );
}
