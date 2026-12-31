import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Prisma } from '@prisma/client';
import {
  DEFAULT_LOBBY_QUALITY_V2_CONFIG,
  DEFAULT_LOBBY_RANKING_PARAMS,
  DEFAULT_LOBBY_ROTATION_CONFIG,
  QUALIFIED_V2_QUALITY_VERSION,
} from '@miniapp/shared';
import { Client } from 'pg';
import pino from 'pino';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// This suite owns a disposable local database. Never load app configuration or a remote URL.
vi.mock('../../lib/db.js', () => ({ prisma: {} }));
vi.mock('./ranking-params.js', () => ({ resolveLobbyRankingParams: vi.fn() }));
// 榜单有自己的集成测试
vi.mock('./board-refresh.js', () => ({ refreshLobbyBoards: vi.fn() }));
import { resolveLobbyRankingParams } from './ranking-params.js';
import { runLobbyRankingRefresh } from '../../lib/lobby-ranking-refresh-job.js';
import {
  computeRawCardStats,
  persistRankingScores,
  type RankingDbClient,
} from './ranking-stats.js';
import { computeDeepExperienceStats } from './deep-experience-stats.js';
import { computeQualityV2Scores } from './quality-score-v2.js';
import { computeRawCardQualityV2Stats, persistQualityV2Scores } from './quality-stats-v2.js';
import { computeRankingScores } from './ranking-score.js';
import {
  updateRecommendation,
  readLobbyHeadRows,
  readReusableRecommendation,
  recordRecommendationExposures,
  type RecommendationDatabase,
  type RecommendationDbClient,
} from './recommendation-repository.js';

const container = `st-lobby-score-${process.pid}-${randomUUID().slice(0, 8)}`;
let client: Client;
let now: number;
let lastQuery: Prisma.Sql;
let databasePort: number;
const migration = () =>
  readFileSync(
    new URL('../../../../shared/migrations/20261102_lobby_quality_rotation.sql', import.meta.url),
    'utf8'
  );
const cardA = '10000000-0000-4000-8000-000000000001';
const cardB = '10000000-0000-4000-8000-000000000002';
const cardC = '10000000-0000-4000-8000-000000000003';
const hour = 60 * 60 * 1000;
const params = DEFAULT_LOBBY_RANKING_PARAMS;

function docker(...args: string[]): string {
  return execFileSync('docker', args, { encoding: 'utf8', timeout: 30_000 }).trim();
}

function sqlOf(query: TemplateStringsArray | Prisma.Sql, values: readonly unknown[]): Prisma.Sql {
  return Array.isArray(query)
    ? Prisma.sql(query as TemplateStringsArray, ...values)
    : (query as Prisma.Sql);
}

// Execute the production tagged SQL, with its actual bindings, rather than a second implementation.
const db = {
  async $queryRaw(query: TemplateStringsArray | Prisma.Sql, ...values: unknown[]) {
    lastQuery = sqlOf(query, values);
    return (await client.query(lastQuery.text, [...lastQuery.values])).rows;
  },
  async $executeRaw(query: TemplateStringsArray | Prisma.Sql, ...values: unknown[]) {
    const sql = sqlOf(query, values);
    return (await client.query(sql.text, [...sql.values])).rowCount ?? 0;
  },
} as unknown as RankingDbClient;

interface Turn {
  user: string;
  card?: string;
  at: number;
  session?: string | null;
  turn?: number | null;
  revision?: number;
  status?: string;
  input?: string;
  reply?: string | null;
  settledAt?: number | null;
  chargedCredits?: number | null;
}

async function turn(input: Turn): Promise<void> {
  // 结算时刻与实扣星尘都在 billing.usage_charges，轮次只存计费编号。
  const hasCharge = input.settledAt != null || input.chargedCredits != null;
  const chargeId = hasCharge ? randomUUID() : null;
  if (chargeId)
    await client.query(
      'INSERT INTO billing.usage_charges (id, settled_at, charged_credits) VALUES ($1, $2, $3)',
      [
        chargeId,
        input.settledAt == null ? null : new Date(input.settledAt),
        input.chargedCredits ?? null,
      ]
    );
  await client.query(
    `INSERT INTO experience.chat_history
      (id,user_id,character_id,session_id,turn_index,revision,created_at,status,user_input,assistant_reply,llm_charge_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
    [
      randomUUID(),
      input.user,
      input.card ?? cardB,
      input.session === undefined ? randomUUID() : input.session,
      input.turn === undefined ? 1 : input.turn,
      input.revision ?? 0,
      new Date(input.at),
      input.status ?? 'success',
      input.input ?? 'synthetic question',
      input.reply === undefined ? 'synthetic answer' : input.reply,
      chargeId,
    ]
  );
}

async function experienced(user: string, firstAt: number, count = 10): Promise<void> {
  const session = randomUUID();
  for (let index = 0; index < count; index += 1) {
    await turn({ user, card: cardA, session, turn: index + 1, at: firstAt + index * 60_000 });
  }
}

async function stats(card = cardB, overrides: Partial<typeof params> = {}) {
  const result = (await computeRawCardStats(db, { ...params, ...overrides })).find(
    (row) => row.characterId === card
  );
  expect(result).toBeDefined();
  return result!;
}

beforeAll(async () => {
  docker(
    'run',
    '-d',
    '--rm',
    '--name',
    container,
    '-p',
    '127.0.0.1::5432',
    '-e',
    'POSTGRES_HOST_AUTH_METHOD=trust',
    'postgres:17'
  );
  const port = Number(docker('port', container, '5432/tcp').split(':').at(-1));
  databasePort = port;
  if (!Number.isInteger(port) || port <= 0) throw new Error('No local test port');
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const candidate = new Client({
      host: '127.0.0.1',
      port,
      user: 'postgres',
      database: 'postgres',
      connectionTimeoutMillis: 1000,
    });
    try {
      await candidate.connect();
      client = candidate;
      break;
    } catch {
      await candidate.end().catch(() => undefined);
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  }
  if (!client) throw new Error('Disposable Postgres did not become ready');
  await client.query(`
    CREATE SCHEMA experience;
    CREATE SCHEMA app_core;
    CREATE SCHEMA miniapp_features;
    CREATE SCHEMA admin;
    CREATE SCHEMA billing;
    CREATE SCHEMA analytics;
    CREATE ROLE anon NOLOGIN;
    CREATE ROLE authenticated NOLOGIN;
    CREATE ROLE service_role NOLOGIN BYPASSRLS;
    CREATE ROLE config_reader NOLOGIN;
    CREATE ROLE first_token_metrics_reader NOLOGIN;
    CREATE TABLE app_core.users(id uuid PRIMARY KEY);
    CREATE TABLE app_core.characters(
      id uuid PRIMARY KEY,
      is_test boolean NOT NULL DEFAULT false,
      enabled boolean NOT NULL DEFAULT true,
      archived_at timestamptz,
      name text NOT NULL DEFAULT '',
      description text NOT NULL DEFAULT '',
      avatar_url text NOT NULL DEFAULT '',
      tags jsonb NOT NULL DEFAULT '[]',
      creator text NOT NULL DEFAULT ''
    );
    CREATE TABLE app_core.character_listings(
      character_id uuid PRIMARY KEY REFERENCES app_core.characters(id) ON DELETE CASCADE,
      enabled boolean NOT NULL DEFAULT true,
      archived_at timestamptz,
      sort_order integer NOT NULL DEFAULT 0
    );
    CREATE TABLE app_core.character_creations(
      character_id uuid PRIMARY KEY,
      owner_user_id uuid,
      state text,
      visibility text,
      approved_revision int,
      card_format text NOT NULL DEFAULT 'simple'
    );
    CREATE TABLE app_core.character_versions(
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      character_id uuid NOT NULL REFERENCES app_core.characters(id) ON DELETE CASCADE,
      audience text NOT NULL CHECK (audience IN ('owner', 'published')),
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE FUNCTION admin.validate_managed_config_value(p_config_key text, p_value jsonb, p_text_value text DEFAULT NULL)
      RETURNS void LANGUAGE plpgsql AS $$ BEGIN
        IF p_config_key = 'prior_guard' THEN RAISE EXCEPTION 'prior validator retained'; END IF;
      END $$;
    REVOKE ALL ON FUNCTION admin.validate_managed_config_value(text,jsonb,text) FROM PUBLIC, anon, authenticated, service_role;
    GRANT EXECUTE ON FUNCTION admin.validate_managed_config_value(text,jsonb,text) TO config_reader WITH GRANT OPTION;
    CREATE TABLE experience.chat_history(
      id uuid PRIMARY KEY, user_id uuid NOT NULL, character_id uuid,
      session_id uuid, turn_index integer, revision integer,
      created_at timestamptz NOT NULL, status text NOT NULL,
      user_input text NOT NULL, assistant_reply text, llm_charge_id uuid
    );
    CREATE TABLE billing.usage_charges(
      id uuid PRIMARY KEY,
      settled_at timestamptz,
      charged_credits numeric
    );
    CREATE TABLE experience.chat_sessions(
      id uuid PRIMARY KEY,
      user_id uuid,
      character_id uuid,
      created_at timestamptz NOT NULL DEFAULT now(),
      deleted_at timestamptz,
      message_count integer NOT NULL DEFAULT 0,
      branch_inherited_turns integer,
      creator_test boolean NOT NULL DEFAULT false
    );
    -- 续章接手的种子会话：统计里一律排除（20261222_continuations_experience.sql）。
    CREATE TABLE experience.continuation_seed_sessions(session_id uuid PRIMARY KEY);
    CREATE INDEX ON experience.chat_history(user_id,created_at);
    CREATE INDEX ON experience.chat_history(character_id,created_at);
    CREATE INDEX ON experience.chat_history(session_id,turn_index,revision);
    CREATE TABLE miniapp_features.character_ranking_scores(
      character_id uuid PRIMARY KEY REFERENCES app_core.characters,
      n_c integer, d30_raw double precision, d30_shrunk double precision,
      k_c integer, r48_raw double precision, score numeric,
      window_days integer,min_users integer,computed_at timestamptz
    );
    CREATE TABLE miniapp_features.character_deep_experience_stats(
      character_id uuid PRIMARY KEY REFERENCES app_core.characters ON DELETE CASCADE,
      deep_session_count bigint NOT NULL DEFAULT 0,
      computed_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE miniapp_features.character_favorites(
      user_id uuid NOT NULL,
      character_id uuid NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (user_id, character_id)
    );
  `);
  const upstreamParamsValidator = readFileSync(
    new URL('../../../../shared/migrations/088_lobby_ranking_params_config.sql', import.meta.url),
    'utf8'
  ).match(/CREATE OR REPLACE FUNCTION admin\.validate_lobby_ranking_params[\s\S]+?\$\$;/)?.[0];
  if (!upstreamParamsValidator) throw new Error('Missing upstream validate_lobby_ranking_params');
  await client.query(upstreamParamsValidator);
  const discovery = readFileSync(
    new URL('../../../../shared/migrations/20261030_creator_characters.sql', import.meta.url),
    'utf8'
  ).match(/CREATE FUNCTION app_core\.can_discover_character[\s\S]+?\$\$;/)?.[0];
  if (!discovery) throw new Error('Missing discovery predicate');
  await client.query(discovery);
  const checkpointSql = readFileSync(
    new URL(
      '../../../../shared/migrations/20261104_lobby_ranking_refresh_state.sql',
      import.meta.url
    ),
    'utf8'
  );
  await client.query(checkpointSql);
  await client.query(checkpointSql);
  await client.query(migration());
  await client.query(migration()); // Idempotent replay must preserve the delegated validator and empty evidence.
  const existing = (
    await client.query<{ definition: string }>(
      `SELECT pg_get_functiondef('admin.validate_managed_config_value(text,jsonb,text)'::regprocedure) AS definition`
    )
  ).rows[0]!.definition;
  const withLaterGuard = existing.replace(
    /BEGIN\s*\n/,
    "BEGIN\n IF p_config_key = 'later_guard' THEN RAISE EXCEPTION 'later validator retained'; END IF;\n"
  );
  if (withLaterGuard === existing)
    throw new Error('Cannot install synthetic later validator guard');
  await client.query(withLaterGuard);
  await client.query(migration()); // Replaying this migration cannot erase a subsequent feature's validation.
  // The replayed migrations predate the 20261123 rename; apply the same renames production got.
  await client.query(`
    ALTER SCHEMA miniapp_features RENAME TO features;
    ALTER TABLE features.character_ranking_scores RENAME TO lobby_ranking_scores;
    ALTER TABLE features.user_lobby_recommendations RENAME TO lobby_recommendations;
    ALTER TABLE features.user_character_exposures RENAME TO lobby_exposures;
  `);
  const v2Migration = readFileSync(
    new URL('../../../../shared/migrations/20261210_lobby_quality_score_v2.sql', import.meta.url),
    'utf8'
  );
  await client.query(v2Migration);
  await client.query(v2Migration); // Idempotent replay after md5-guarded function upgrade.
  const channelMigration = readFileSync(
    new URL(
      '../../../../shared/migrations/20261216_lobby_elimination_fast_slow_channels.sql',
      import.meta.url
    ),
    'utf8'
  );
  await client.query(channelMigration);
  await client.query(channelMigration); // Idempotent replay of fast/slow dual-channel view.
  const perCardNoticeMigration = readFileSync(
    new URL(
      '../../../../shared/migrations/20261216_lobby_elimination_per_card_notifications.sql',
      import.meta.url
    ),
    'utf8'
  );
  await client.query(perCardNoticeMigration);
  await client.query(perCardNoticeMigration); // Idempotent replay of n_c >= 10 fast-channel view & custom notice RPCs.
}, 60_000);

beforeEach(async () => {
  await client.query('BEGIN');
  now = (await client.query<{ now: Date }>('SELECT now()')).rows[0]!.now.getTime();
  await client.query('INSERT INTO app_core.characters VALUES ($1),($2),($3)', [
    cardA,
    cardB,
    cardC,
  ]);
});
afterEach(async () => {
  await client?.query('ROLLBACK');
});
afterAll(async () => {
  await client?.end();
  try {
    docker('rm', '-f', container);
  } catch {
    /* already removed */
  }
});

describe('评分刷新去重（本地 PG17）', () => {
  it('只有成功提交才开始24小时窗口，配置、锁竞争和事务失败走正确分支', async () => {
    const url = `postgresql://postgres@127.0.0.1:${databasePort}/postgres`;
    const seed = new Client({ connectionString: url });
    const card = randomUUID();
    const seenEvents: string[] = [];
    const log = pino(
      {},
      {
        write(line) {
          seenEvents.push(JSON.parse(line).event);
        },
      }
    );
    const run = async (expected: string) => {
      seenEvents.length = 0;
      await runLobbyRankingRefresh(log);
      expect(seenEvents).toEqual([expected]);
    };
    await seed.connect();
    vi.stubEnv('DIRECT_URL', url);
    const config = { params, version: 1, degraded: false };
    vi.mocked(resolveLobbyRankingParams).mockResolvedValue(config);
    try {
      await seed.query('INSERT INTO app_core.characters VALUES ($1)', [card]);
      await seed.query(
        `INSERT INTO experience.chat_history (id,user_id,character_id,created_at,status,user_input)
        VALUES ($1,$2,$3,now(),'failed','synthetic')`,
        [randomUUID(), randomUUID(), card]
      );
      await seed.query('SELECT pg_advisory_lock(740074)');
      await run('lobby_ranking.skipped_locked');
      await seed.query('SELECT pg_advisory_unlock(740074)');
      await run('lobby_ranking.completed');
      const computed = async () =>
        (
          await seed.query(
            'SELECT computed_at::text AS at FROM features.lobby_ranking_scores WHERE character_id=$1',
            [card]
          )
        ).rows[0].at;
      const initial = await computed();
      // A change only to recommendation presentation must not invalidate global quality.
      vi.mocked(resolveLobbyRankingParams).mockResolvedValue({
        ...config,
        version: 2,
        params: { ...params, rotation: DEFAULT_LOBBY_ROTATION_CONFIG },
      });
      await run('lobby_ranking.skipped_fresh');
      expect(await computed()).toBe(initial);
      vi.mocked(resolveLobbyRankingParams).mockResolvedValue({
        ...config,
        version: 3,
        params: {
          ...params,
          quality_v2: { ...DEFAULT_LOBBY_QUALITY_V2_CONFIG, half_life_days: 30 },
        },
      });
      // Fail *after* scores are written to make a partial commit detectable.
      await seed.query(`CREATE FUNCTION features.fail_test_checkpoint() RETURNS trigger
        LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'synthetic checkpoint failure'; END $$;
        CREATE TRIGGER reject_marker BEFORE INSERT OR UPDATE ON features.lobby_ranking_refresh_state
        FOR EACH ROW EXECUTE FUNCTION features.fail_test_checkpoint()`);
      await run('lobby_ranking.failed');
      expect(await computed()).toBe(initial);
      await seed.query('DROP TRIGGER reject_marker ON features.lobby_ranking_refresh_state');
      await run('lobby_ranking.completed');
      expect(await computed()).not.toBe(initial);
      await run('lobby_ranking.skipped_fresh');
      await seed.query(
        "UPDATE features.lobby_ranking_refresh_state SET completed_at=now()-interval '24 hours'"
      );
      await run('lobby_ranking.completed');
      if (process.env.ST_LOBBY_SCORE_BENCHMARK === '1') {
        // Compare an expired checkpoint and an immediate restart on identical data.
        await seed.query(
          `INSERT INTO experience.chat_history
          (id,user_id,character_id,created_at,status,user_input,assistant_reply)
          SELECT gen_random_uuid(), md5((n % 500)::text)::uuid, $1::uuid,
            now() - n % 96 * interval '1 hour', 'success', 'synthetic', 'synthetic'
          FROM generate_series(1,40000) n`,
          [card]
        );
        const samples = [];
        for (let i = 0; i < 5; i++) {
          await seed.query(
            "UPDATE features.lobby_ranking_refresh_state SET completed_at=now()-interval '25 hours'"
          );
          const start = performance.now();
          await run('lobby_ranking.completed');
          const first = performance.now();
          await run('lobby_ranking.skipped_fresh');
          samples.push({
            recomputedMs: Math.round(first - start),
            reusedMs: Math.round(performance.now() - first),
          });
        }
        process.stdout.write(JSON.stringify({ fixtureTurns: 40001, samples }) + '\n');
      }
      const grants = await seed.query(`SELECT relrowsecurity AS rls,
        has_table_privilege('authenticated',oid,'SELECT') AS authed,
        has_table_privilege('anon',oid,'SELECT') AS anon FROM pg_class
        WHERE oid='features.lobby_ranking_refresh_state'::regclass`);
      expect(grants.rows).toEqual([{ rls: true, authed: false, anon: false }]);
    } finally {
      vi.unstubAllEnvs();
      await seed.query(
        'DROP TRIGGER IF EXISTS reject_marker ON features.lobby_ranking_refresh_state'
      );
      await seed.query('DELETE FROM features.lobby_ranking_refresh_state');
      await seed.query('DELETE FROM features.lobby_ranking_scores WHERE character_id=$1', [card]);
      await seed.query('DELETE FROM experience.chat_history WHERE character_id=$1', [card]);
      await seed.query('DELETE FROM app_core.characters WHERE id=$1', [card]);
      await seed.end();
    }
  }, 60_000);
});

describe('角色卡深度体验 session 统计（本地 PG17）', () => {
  it('按30分钟切session、21轮计数并合并同轮revision', async () => {
    const user = randomUUID();
    const firstSession = randomUUID();
    const secondSession = randomUUID();
    const exactlyTwentySession = randomUUID();
    const legacyUser = randomUUID();
    const legacyBase = now - 10 * hour;

    for (let turnIndex = 1; turnIndex <= 21; turnIndex += 1) {
      await turn({
        user,
        card: cardA,
        session: firstSession,
        turn: turnIndex,
        at: now - 4 * hour + turnIndex * 60_000,
      });
    }
    // A regenerated revision must not add a turn, even though it has its own row.
    await turn({
      user,
      card: cardA,
      session: firstSession,
      turn: 1,
      revision: 1,
      at: now - 4 * hour + 30_000,
    });

    // The first turn is 30 minutes and one second after the previous session's last turn.
    for (let turnIndex = 1; turnIndex <= 21; turnIndex += 1) {
      await turn({
        user,
        card: cardA,
        session: secondSession,
        turn: turnIndex,
        at: now - 4 * hour + 51 * 60_000 + 1_000 + (turnIndex - 1) * 60_000,
      });
    }

    for (let turnIndex = 1; turnIndex <= 20; turnIndex += 1) {
      await turn({
        user,
        card: cardB,
        session: exactlyTwentySession,
        turn: turnIndex,
        at: now - 3 * hour + turnIndex * 60_000,
      });
    }

    for (let index = 0; index < 21; index += 1) {
      await turn({
        user: legacyUser,
        card: cardC,
        session: null,
        turn: null,
        at: legacyBase + index * 60_000,
      });
    }

    const stats = await computeDeepExperienceStats(db);
    expect(stats.find((row) => row.characterId === cardA)?.deepSessionCount).toBe(2);
    expect(stats.find((row) => row.characterId === cardB)?.deepSessionCount).toBe(0);
    expect(stats.find((row) => row.characterId === cardC)?.deepSessionCount).toBe(1);
  });
});

describe('角色评分的平台资历门槛（本地 PG17）', () => {
  it('同时满足满24小时与10轮才入样，24小时边界可入样', async () => {
    const qualified = randomUUID();
    const tooYoung = randomUUID();
    const tooFew = randomUUID();
    const contactAt = now - hour;
    await experienced(qualified, contactAt - 24 * hour);
    await experienced(tooYoung, contactAt - 24 * hour + 1);
    await experienced(tooFew, contactAt - 48 * hour, 9);
    for (const user of [qualified, tooYoung, tooFew]) await turn({ user, at: contactAt });
    expect(await stats()).toMatchObject({
      sampleSize: 1,
      d30Raw: 1 / 30,
      returnSampleSize: 0,
      r48Raw: null,
    });
  });

  it('首触后才完成第10轮或同刻完成不能反向获得该卡资格', async () => {
    for (const offset of [0, 1]) {
      const user = randomUUID();
      await experienced(user, now - 72 * hour, 9);
      await turn({ user, at: now - 24 * hour, status: 'error', reply: null });
      await turn({ user, card: cardA, at: now - 24 * hour + offset });
      await turn({ user, at: now - hour });
    }
    expect(await stats()).toMatchObject({ sampleSize: 0, d30Raw: null, returnSampleSize: 0 });
  });

  it('新人在这张卡聊得再长，也不会用本卡表现把自己选进样本', async () => {
    const user = randomUUID();
    const session = randomUUID();
    for (let index = 0; index < 30; index += 1)
      await turn({ user, session, turn: index + 1, at: now - 72 * hour + index * hour });
    await turn({ user, at: now - hour });
    expect(await stats()).toMatchObject({ sampleSize: 0, d30Raw: null, returnSampleSize: 0 });
    await turn({ user, card: cardC, at: now - hour });
    expect(await stats(cardC)).toMatchObject({ sampleSize: 1, d30Raw: 1 / 30 });
  });

  it('失败、空白输入/回复不能凑有效轮次', async () => {
    const user = randomUUID();
    await experienced(user, now - 72 * hour, 9);
    await turn({ user, card: cardA, at: now - 60 * hour, status: 'error' });
    await turn({ user, card: cardA, at: now - 59 * hour, reply: ' \n\t ' });
    await turn({ user, card: cardA, at: now - 58 * hour, input: '\n\t' });
    await turn({ user, at: now - hour });
    expect(await stats()).toMatchObject({ sampleSize: 0, d30Raw: null });
  });

  it('重生成不凑轮数；较晚成功或结算不能借用早先失败时间', async () => {
    const repeated = randomUUID();
    const session = randomUUID();
    for (let revision = 0; revision < 12; revision += 1)
      await turn({
        user: repeated,
        card: cardA,
        session,
        turn: 1,
        revision,
        at: now - 72 * hour + revision * 1000,
      });
    await turn({ user: repeated, at: now - hour });
    for (const settled of [false, true]) {
      const user = randomUUID();
      await experienced(user, now - 72 * hour, 9);
      const ownSession = randomUUID();
      await turn({
        user,
        card: cardA,
        session: ownSession,
        at: now - 48 * hour,
        status: 'error',
        reply: null,
      });
      await turn({
        user,
        card: cardA,
        session: ownSession,
        revision: 1,
        at: now - (settled ? 47 : 1) * hour,
        settledAt: settled ? now - hour : null,
      });
      await turn({ user, at: now - 24 * hour });
    }
    expect(await stats()).toMatchObject({ sampleSize: 0, d30Raw: null });
  });

  it('平台资历取全历史；ST旧行仍可计资历；不受R48回看配置裁剪', async () => {
    const user = randomUUID();
    for (let index = 0; index < 10; index += 1)
      await turn({
        user,
        card: cardA,
        session: null,
        turn: null,
        at: now - (120 * 24 + index) * hour,
      });
    await turn({ user, at: now - hour });
    expect(await stats(cardB, { first_touch_lookback_days: 1 })).toMatchObject({
      sampleSize: 1,
      d30Raw: 1 / 30,
    });
  });

  it('合格用户D30按轮去重，R48保持观察期和30分钟会话间隔', async () => {
    const returning = randomUUID();
    const absent = randomUUID();
    const pending = randomUUID();
    for (const user of [returning, absent, pending]) await experienced(user, now - 120 * hour);
    const session = randomUUID();
    await turn({ user: returning, session, at: now - 60 * hour });
    await turn({ user: returning, session, revision: 1, at: now - 60 * hour + 1000 });
    await turn({ user: returning, at: now - 59 * hour });
    await turn({ user: absent, at: now - 60 * hour });
    await turn({ user: pending, at: now - hour });
    const value = await stats();
    expect(value.sampleSize).toBe(3);
    expect(value.d30Raw).toBeCloseTo(4 / 3 / 30);
    expect(value.returnSampleSize).toBe(2);
    expect(value.r48Raw).toBe(0.5);
  });

  it('零合格样本覆盖旧污染统计，不保留旧成熟资格', async () => {
    await client.query(
      'INSERT INTO features.lobby_ranking_scores(character_id,n_c,score) VALUES ($1,100,99)',
      [cardB]
    );
    await turn({ user: randomUUID(), at: now - hour });
    const raw = await computeRawCardStats(db, params);
    expect(raw).toHaveLength(1);
    expect(raw[0]).toMatchObject({
      characterId: cardB,
      sampleSize: 0,
      d30Raw: null,
      returnSampleSize: 0,
      r48Raw: null,
    });
    await persistRankingScores(db, computeRankingScores(raw, params), params);
    expect(
      (
        await client.query(
          'SELECT n_c,k_c,min_users FROM features.lobby_ranking_scores WHERE character_id=$1',
          [cardB]
        )
      ).rows[0]
    ).toEqual({ n_c: 0, k_c: 0, min_users: 20 });
  });

  it('旧记录缺turn_index按物理行计资历；同刻不同轮次不切出假回访', async () => {
    const user = randomUUID();
    const legacySession = randomUUID();
    for (let index = 0; index < 10; index += 1)
      await turn({
        user,
        card: cardA,
        session: legacySession,
        turn: null,
        at: now - 120 * hour + index * 60_000,
      });
    const session = randomUUID();
    await turn({ user, session, turn: 1, at: now - 60 * hour });
    await turn({ user, session, turn: 2, at: now - 60 * hour });
    expect(await stats()).toMatchObject({
      sampleSize: 1,
      d30Raw: 2 / 30,
      returnSampleSize: 1,
      r48Raw: 0,
    });
    await turn({ user, session, turn: 3, at: now - 60 * hour + 31 * 60_000 });
    expect(await stats()).toMatchObject({
      sampleSize: 1,
      d30Raw: 3 / 30,
      returnSampleSize: 1,
      r48Raw: 1,
    });
  });

  it.skipIf(process.env.ST_LOBBY_SCORE_BENCHMARK !== '1')(
    '40万虚构轮次执行计划，不读远端数据',
    async () => {
      await client.query(
        `INSERT INTO experience.chat_history
      (id,user_id,character_id,session_id,turn_index,revision,created_at,status,user_input,assistant_reply)
      SELECT md5('row-'||u||'-'||t)::uuid,md5('user-'||u)::uuid,
        CASE WHEN t<=10 THEN $1::uuid ELSE $2::uuid END,
        md5('session-'||u)::uuid,t,0,
        now()-interval '10 days'+CASE WHEN t<=10 THEN t*interval '1 minute' ELSE interval '2 days'+t*interval '1 minute' END,
        'success','synthetic question','synthetic answer'
      FROM generate_series(1,10000) u CROSS JOIN generate_series(1,40) t`,
        [cardA, cardB]
      );
      await client.query('ANALYZE experience.chat_history');
      expect((await stats()).sampleSize).toBe(10000);
      const plan = (
        await client.query(`EXPLAIN (ANALYZE,BUFFERS,FORMAT JSON) ${lastQuery.text}`, [
          ...lastQuery.values,
        ])
      ).rows[0]!['QUERY PLAN'][0];
      // Only aggregate performance diagnostics; fixture bodies/identities never enter the report.
      process.stdout.write(
        JSON.stringify({
          benchmarkRows: 400000,
          executionMs: plan['Execution Time'],
          planningMs: plan['Planning Time'],
          sharedHitBlocks: plan.Plan['Shared Hit Blocks'],
          tempReadBlocks: plan.Plan['Temp Read Blocks'],
          tempWrittenBlocks: plan.Plan['Temp Written Blocks'],
        }) + '\n'
      );
    },
    90_000
  );
});

const rotationConfig = {
  ...DEFAULT_LOBBY_ROTATION_CONFIG,
  interval_hours: 24,
  enabled: true,
  rollout_percent: 100,
};
const recommendationDb: RecommendationDatabase = {
  $transaction: async (run) => run(db as RecommendationDbClient),
};
const fixedOrder = (ids = [cardA, cardB, cardC]) => ({
  characterIds: ids,
  headIds: ids.slice(0, 12),
  degraded: false,
});
const recommendationOptions = (at = now, ids = [cardA, cardB, cardC]) => ({
  now: new Date(at),
  config: rotationConfig,
  visibleIds: ids,
  build: () => fixedOrder(ids),
});

function postgresTransactionDatabase(): RecommendationDatabase {
  return {
    async $transaction(run) {
      const connection = new Client({
        host: '127.0.0.1',
        port: databasePort,
        user: 'postgres',
        database: 'postgres',
        connectionTimeoutMillis: 1500,
      });
      await connection.connect();
      const transaction = {
        async $queryRaw(query: TemplateStringsArray | Prisma.Sql, ...values: unknown[]) {
          const sql = sqlOf(query, values);
          return (await connection.query(sql.text, [...sql.values])).rows;
        },
        async $executeRaw(query: TemplateStringsArray | Prisma.Sql, ...values: unknown[]) {
          const sql = sqlOf(query, values);
          return (await connection.query(sql.text, [...sql.values])).rowCount ?? 0;
        },
      } as unknown as RecommendationDbClient;
      try {
        await connection.query('BEGIN');
        const result = await run(transaction);
        await connection.query('COMMIT');
        return result;
      } catch (error) {
        await connection.query('ROLLBACK');
        throw error;
      } finally {
        await connection.end();
      }
    },
  };
}

describe('推荐批次真实PG迁移、权限和并发', () => {
  it('迁移对浏览器角色拒绝私有读写，服务端保留权限，旧validator仍生效', async () => {
    const rows = (
      await client.query(`SELECT relname,relrowsecurity FROM pg_class WHERE oid IN
      ('features.lobby_recommendations'::regclass,'features.lobby_exposures'::regclass)`)
    ).rows;
    expect(rows).toHaveLength(2);
    expect(rows.every((row) => row.relrowsecurity)).toBe(true);
    for (const role of ['anon', 'authenticated']) {
      const acl = (
        await client.query(
          `SELECT has_table_privilege($1,'features.lobby_recommendations','SELECT') AS can_read,
        has_table_privilege($1,'features.lobby_exposures','INSERT') AS can_write`,
          [role]
        )
      ).rows[0];
      expect(acl).toEqual({ can_read: false, can_write: false });
    }
    expect(
      (
        await client.query(
          `SELECT has_table_privilege('service_role','features.lobby_recommendations','SELECT,INSERT,UPDATE') AS allowed`
        )
      ).rows[0].allowed
    ).toBe(true);
    const validatorAcl = (
      await client.query(`SELECT grantee::regrole::text AS role,is_grantable
      FROM pg_proc p,LATERAL aclexplode(p.proacl) a
      WHERE p.oid='admin.validate_managed_config_value(text,jsonb,text)'::regprocedure AND grantee='config_reader'::regrole`)
    ).rows;
    expect(validatorAcl).toEqual([{ role: 'config_reader', is_grantable: true }]);
    await client.query('SAVEPOINT validator');
    await expect(
      client.query(`SELECT admin.validate_managed_config_value('prior_guard','{}'::jsonb,NULL)`)
    ).rejects.toThrow('prior validator retained');
    await client.query('ROLLBACK TO SAVEPOINT validator');
    await expect(
      client.query(`SELECT admin.validate_managed_config_value('later_guard','{}'::jsonb,NULL)`)
    ).rejects.toThrow('later validator retained');
    await client.query('ROLLBACK TO SAVEPOINT validator');
    await expect(
      client.query(
        `SELECT admin.validate_managed_config_value('lobby_ranking_params',$1::jsonb,NULL)`,
        [JSON.stringify({ ...params, rotation: { ...rotationConfig, interval_hours: 0 } })]
      )
    ).rejects.toThrow();
    await client.query('ROLLBACK TO SAVEPOINT validator');
    await client.query(
      `SELECT admin.validate_managed_config_value('lobby_ranking_params',$1::jsonb,NULL)`,
      [JSON.stringify({ ...params, rotation: rotationConfig })]
    );
  });

  it('只读打开复用已存批次，到期才走原事务；试聊返回可恢复上一批', async () => {
    const user = randomUUID(),
      other = randomUUID();
    await client.query('INSERT INTO app_core.users VALUES ($1),($2)', [user, other]);
    const first = await updateRecommendation(
      recommendationDb,
      user,
      { action: 'open', request_id: randomUUID() },
      recommendationOptions()
    );
    const open = { action: 'open' as const, request_id: randomUUID() };
    const atExpiry = new Date(now + 24 * hour);
    expect((await readReusableRecommendation(db, user, open, new Date(now)))?.batch_id).toBe(
      first.batch_id
    );
    expect(await readReusableRecommendation(db, other, open, new Date(now))).toBeNull();
    expect(await readReusableRecommendation(db, user, open, atExpiry)).toBeNull();
    await updateRecommendation(recommendationDb, user, open, recommendationOptions(+atExpiry));
    const resume = {
      action: 'resume' as const,
      request_id: randomUUID(),
      expected_batch_id: first.batch_id,
    };
    expect((await readReusableRecommendation(db, user, resume, atExpiry))?.character_ids).toEqual(
      first.character_ids
    );
    expect((await readReusableRecommendation(db, user, resume, atExpiry))?.batch_id).toBe(
      first.batch_id
    );
  });

  it('首屏按批次顺序补满12张；私密、下架、未审核和测试卡连摘要也不传', async () => {
    const ids = Array.from({ length: 18 }, () => randomUUID());
    await client.query('INSERT INTO app_core.characters(id) SELECT unnest($1::uuid[])', [ids]);
    await client.query(
      'INSERT INTO app_core.character_listings(character_id, sort_order) SELECT id, ord::int FROM unnest($1::uuid[]) WITH ORDINALITY AS u(id, ord)',
      [ids]
    );
    await client.query('UPDATE app_core.characters SET is_test=true WHERE id=$1', [ids[0]]);
    await client.query(
      'UPDATE app_core.character_listings SET archived_at=now() WHERE character_id=$1',
      [ids[1]]
    );
    await client.query(
      `INSERT INTO app_core.character_creations(character_id,state,visibility,approved_revision) VALUES
      ($1,'ready','private',1),($2,'ready','public',NULL),($3,'ready','public',1)`,
      [ids[2], ids[3], ids[4]]
    );
    const visible = await readLobbyHeadRows(db, ids);
    expect(visible.map((row) => row.id)).toEqual(ids.slice(4, 16));
    expect(await readLobbyHeadRows(db, ids.slice(0, 5))).toHaveLength(1);
  });

  it('满24h仅open更新，resume保现场，CAS缺失/旧值和重复请求不额外换批', async () => {
    const user = randomUUID();
    await client.query('INSERT INTO app_core.users VALUES ($1)', [user]);
    const firstId = randomUUID();
    const first = await updateRecommendation(
      recommendationDb,
      user,
      { action: 'open', request_id: firstId },
      recommendationOptions()
    );
    expect(Date.parse(first.expires_at!) - Date.parse(first.generated_at!)).toBe(24 * hour);
    const resume = await updateRecommendation(
      recommendationDb,
      user,
      { action: 'resume', request_id: randomUUID(), expected_batch_id: firstId },
      recommendationOptions(now + 25 * hour)
    );
    expect(resume.batch_id).toBe(firstId);
    const tooEarly = await updateRecommendation(
      recommendationDb,
      user,
      { action: 'open', request_id: randomUUID() },
      recommendationOptions(now + 24 * hour - 1)
    );
    expect(tooEarly.batch_id).toBe(firstId);
    const atBoundary = await updateRecommendation(
      recommendationDb,
      user,
      { action: 'open', request_id: randomUUID() },
      recommendationOptions(now + 24 * hour)
    );
    expect(atBoundary.batch_id).not.toBe(firstId);
    for (const expected of [undefined, firstId]) {
      const stale = await updateRecommendation(
        recommendationDb,
        user,
        { action: 'refresh', request_id: randomUUID(), expected_batch_id: expected },
        recommendationOptions(now + 24 * hour)
      );
      expect(stale.batch_id).toBe(atBoundary.batch_id);
    }
    const refresh = {
      action: 'refresh' as const,
      request_id: randomUUID(),
      expected_batch_id: atBoundary.batch_id,
    };
    const next = await updateRecommendation(
      recommendationDb,
      user,
      refresh,
      recommendationOptions(now + 25 * hour)
    );
    const retried = await updateRecommendation(
      recommendationDb,
      user,
      refresh,
      recommendationOptions(now + 26 * hour)
    );
    expect(retried.batch_id).toBe(next.batch_id);
    expect(retried.generated_at).toBe(next.generated_at);
  });

  it('撤回、曝光去重和下架补位保持归属，不接受其他用户批次', async () => {
    const user = randomUUID(),
      other = randomUUID();
    await client.query('INSERT INTO app_core.users VALUES ($1),($2)', [user, other]);
    const first = await updateRecommendation(
      recommendationDb,
      user,
      { action: 'open', request_id: randomUUID() },
      recommendationOptions()
    );
    const input = { batch_id: first.batch_id!, character_ids: [cardA, cardA] };
    expect(
      await recordRecommendationExposures(
        recommendationDb,
        user,
        input,
        [cardA, cardB, cardC],
        new Date(now)
      )
    ).toBe(1);
    expect(
      await recordRecommendationExposures(
        recommendationDb,
        other,
        input,
        [cardA, cardB, cardC],
        new Date(now + hour)
      )
    ).toBe(0);
    const next = await updateRecommendation(
      recommendationDb,
      user,
      { action: 'refresh', request_id: randomUUID(), expected_batch_id: first.batch_id },
      recommendationOptions(now + hour)
    );
    const restored = await updateRecommendation(
      recommendationDb,
      user,
      {
        action: 'undo',
        request_id: randomUUID(),
        expected_batch_id: next.batch_id,
        restore_batch_id: first.batch_id,
      },
      recommendationOptions(now + hour + 1000)
    );
    expect(restored.batch_id).toBe(first.batch_id);
    expect(
      await recordRecommendationExposures(
        recommendationDb,
        user,
        input,
        [cardA, cardB, cardC],
        new Date(now + 2 * hour)
      )
    ).toBe(0);
    expect(
      (
        await client.query('SELECT last_seen_at FROM features.lobby_exposures WHERE user_id=$1', [
          user,
        ])
      ).rows[0].last_seen_at.getTime()
    ).toBe(now);
    const removed = await updateRecommendation(
      recommendationDb,
      user,
      { action: 'resume', request_id: randomUUID(), expected_batch_id: first.batch_id },
      recommendationOptions(now + 2 * hour, [cardB, cardC])
    );
    expect(removed.character_ids).toEqual([cardB, cardC]);
    expect(
      await recordRecommendationExposures(
        recommendationDb,
        user,
        { ...input, character_ids: [cardA] },
        [cardB, cardC],
        new Date(now + 2 * hour)
      )
    ).toBe(0);
  });

  it('可信质量只来自新口径，缺样本保留历史，新低分覆盖旧高分', async () => {
    await client.query(
      'INSERT INTO features.lobby_ranking_scores(character_id,n_c,score) VALUES ($1,100,99)',
      [cardA]
    );
    expect(
      (
        await client.query(
          'SELECT quality_version,trusted_score FROM features.lobby_ranking_scores WHERE character_id=$1',
          [cardA]
        )
      ).rows[0]
    ).toEqual({ quality_version: null, trusted_score: null });
    const mature = {
      characterId: cardA,
      sampleSize: 25,
      d30Raw: 20,
      d30Shrunk: 19,
      returnSampleSize: 20,
      r48Raw: 0.8,
      score: 85,
    };
    await persistRankingScores(db, [mature]);
    await persistRankingScores(db, [{ ...mature, sampleSize: 0, d30Raw: null, score: 0 }]);
    let row = (
      await client.query(
        'SELECT n_c,quality_version,trusted_score FROM features.lobby_ranking_scores WHERE character_id=$1',
        [cardA]
      )
    ).rows[0];
    expect(row.n_c).toBe(0);
    expect(Number(row.trusted_score)).toBe(85);
    expect(row.quality_version).toBe('qualified-v1');
    await persistRankingScores(db, [{ ...mature, score: 30 }]);
    row = (
      await client.query(
        'SELECT trusted_score FROM features.lobby_ranking_scores WHERE character_id=$1',
        [cardA]
      )
    ).rows[0];
    expect(Number(row.trusted_score)).toBe(30);
    await persistRankingScores(db, [{ ...mature, characterId: cardB }]);
    row = (
      await client.query(
        'SELECT n_c,trusted_score FROM features.lobby_ranking_scores WHERE character_id=$1',
        [cardA]
      )
    ).rows[0];
    expect(row.n_c).toBe(0);
    expect(Number(row.trusted_score)).toBe(30);
  });

  it('独立连接同时刷新只生成一次，跨用户批次互不串用', async () => {
    const concurrent = postgresTransactionDatabase();
    const user = randomUUID(),
      other = randomUUID(),
      card = randomUUID();
    await concurrent.$transaction(async (tx) => {
      await tx.$executeRaw`INSERT INTO app_core.users(id) VALUES (${user}::uuid),(${other}::uuid)`;
      await tx.$executeRaw`INSERT INTO app_core.characters(id) VALUES (${card}::uuid)`;
    });
    try {
      const options = recommendationOptions(now, [card]);
      const first = await updateRecommendation(
        concurrent,
        user,
        { action: 'open', request_id: randomUUID() },
        options
      );
      let builds = 0;
      const results = await Promise.all(
        Array.from({ length: 4 }, () =>
          updateRecommendation(
            concurrent,
            user,
            { action: 'refresh', request_id: randomUUID(), expected_batch_id: first.batch_id },
            {
              ...options,
              build: () => {
                builds++;
                return fixedOrder([card]);
              },
            }
          )
        )
      );
      expect(builds).toBe(1);
      expect(new Set(results.map((result) => result.batch_id)).size).toBe(1);
      expect(
        await recordRecommendationExposures(
          concurrent,
          other,
          { batch_id: results[0]!.batch_id!, character_ids: [card] },
          [card],
          new Date(now)
        )
      ).toBe(0);
    } finally {
      await concurrent.$transaction(async (tx) => {
        await tx.$executeRaw`DELETE FROM app_core.users WHERE id IN (${user}::uuid,${other}::uuid)`;
        await tx.$executeRaw`DELETE FROM app_core.characters WHERE id=${card}::uuid`;
      });
    }
  });

  it('qualified-v2 真实PG聚合：剔除新人/作者/继承轮、版本折扣、清空旧trusted列及连续两周淘汰视图', async () => {
    const author = randomUUID();
    const newbie = randomUUID();
    const veterans = Array.from({ length: 16 }, () => randomUUID());
    const bouncers = Array.from({ length: 12 }, () => randomUUID());
    const poorCard = randomUUID();
    const goodCard = randomUUID();
    await client.query(
      `INSERT INTO app_core.characters(id, name) VALUES ($1, '劣质候选卡'), ($2, '王牌好卡')`,
      [poorCard, goodCard]
    );
    await client.query(
      `INSERT INTO app_core.character_listings(character_id, sort_order) VALUES ($1, 10), ($2, 20)`,
      [poorCard, goodCard]
    );
    await client.query(
      `INSERT INTO app_core.character_creations(character_id, owner_user_id, state, visibility, approved_revision)
       VALUES ($1, $2, 'ready', 'public', 1), ($3, $4, 'ready', 'public', 1)`,
      [poorCard, author, goodCard, randomUUID()]
    );
    // Multiple published versions on goodCard (plus a later owner-only draft that must NOT discount published turns)
    await client.query(
      `INSERT INTO app_core.character_versions(character_id, audience, created_at)
       VALUES ($1, 'published', to_timestamp($2 / 1000.0)),
              ($1, 'published', to_timestamp($3 / 1000.0)),
              ($1, 'owner', to_timestamp($4 / 1000.0))`,
      [goodCard, now - 40 * 24 * hour, now - 5 * 24 * hour, now - 1 * 24 * hour]
    );
    // Legacy trusted_score on poorCard must be completely wiped to NULL on v2 persist
    await client.query(
      `INSERT INTO features.lobby_ranking_scores(
         character_id, n_c, score, window_days, min_users, quality_version,
         trusted_score, trusted_sample_size, trusted_at
       ) VALUES ($1, 30, 88, 80, 20, 'qualified-v1', 88, 30, now())`,
      [poorCard]
    );

    // Author, talker veterans, and room-bouncer veterans earn platform seniority (>=24h + 10 turns on cardA)
    await experienced(author, now - 30 * 24 * hour, 12);
    for (const vet of [...veterans, ...bouncers]) {
      await experienced(vet, now - 30 * 24 * hour, 12);
    }
    await client.query('INSERT INTO app_core.users(id) SELECT unnest($1::uuid[])', [
      [author, newbie, ...veterans, ...bouncers],
    ]);
    // 12 veteran bouncers see poorCard in lobby and enter its chat room, then bounce with 0 turns!
    for (const bouncer of bouncers) {
      await client.query(
        `INSERT INTO features.lobby_exposures(user_id, character_id, last_seen_at, seen_batch_ids)
         VALUES ($1, $2, to_timestamp($3 / 1000.0), ARRAY[$4::uuid])`,
        [bouncer, poorCard, now - 8 * 24 * hour, randomUUID()]
      );
      await client.query(
        `INSERT INTO experience.chat_sessions(id, user_id, character_id, created_at)
         VALUES ($1, $2, $3, to_timestamp($4 / 1000.0))`,
        [randomUUID(), bouncer, poorCard, now - 8 * 24 * hour + 5_000]
      );
    }

    // Author self-plays 25 turns + favorites poorCard -> MUST be excluded
    const authorSess = randomUUID();
    await client.query(
      `INSERT INTO experience.chat_sessions(id, user_id, character_id, created_at, branch_inherited_turns)
       VALUES ($1, $2, $3, to_timestamp($4 / 1000.0), 20)`,
      [authorSess, author, poorCard, now - 10 * 24 * hour]
    );
    for (let t = 21; t <= 45; t++) {
      await turn({
        user: author,
        card: poorCard,
        session: authorSess,
        turn: t,
        at: now - 10 * 24 * hour + t * 60_000,
        chargedCredits: 10,
      });
    }
    await client.query(
      `INSERT INTO features.character_favorites(user_id, character_id) VALUES ($1, $2)`,
      [author, poorCard]
    );

    // Newbie chats 25 turns on poorCard -> MUST be excluded
    const newbieSess = randomUUID();
    for (let t = 1; t <= 25; t++) {
      await turn({
        user: newbie,
        card: poorCard,
        session: newbieSess,
        turn: t,
        at: now - 9 * 24 * hour + t * 60_000,
      });
    }

    // 12 genuine veterans try poorCard 10 days ago: only 1 valid turn (+ 20 inherited turns that must not count!), no return, no favorite, no stardust
    for (const vet of veterans) {
      const sess = randomUUID();
      await client.query(
        `INSERT INTO experience.chat_sessions(id, user_id, character_id, created_at, branch_inherited_turns)
         VALUES ($1, $2, $3, to_timestamp($4 / 1000.0), 20)`,
        [sess, vet, poorCard, now - 10 * 24 * hour]
      );
      // Inherited turn (turn <= branch_inherited_turns) must be ignored
      await turn({
        user: vet,
        card: poorCard,
        session: sess,
        turn: 5,
        at: now - 10 * 24 * hour + 1_000,
      });
      // Single actual turn (turn 21 > 20)
      await turn({
        user: vet,
        card: poorCard,
        session: sess,
        turn: 21,
        at: now - 10 * 24 * hour + 60_000,
      });
      // Meanwhile on goodCard (recent, post-v2 release 2 days ago): 22 charged turns + favorite
      const goodSess = randomUUID();
      for (let t = 1; t <= 22; t++) {
        await turn({
          user: vet,
          card: goodCard,
          session: goodSess,
          turn: t,
          at: now - 2 * 24 * hour + t * 60_000,
          chargedCredits: 5,
        });
      }
      await client.query(
        `INSERT INTO features.character_favorites(user_id, character_id) VALUES ($1, $2)`,
        [vet, goodCard]
      );
    }

    const rawV2 = await computeRawCardQualityV2Stats(db, DEFAULT_LOBBY_QUALITY_V2_CONFIG);
    const poorRaw = rawV2.find((r) => r.characterId === poorCard)!;
    const goodRaw = rawV2.find((r) => r.characterId === goodCard)!;
    expect(poorRaw.rawTalkUsers).toBe(16); // Author & newbie & 0-turn bouncers excluded from talkers!
    expect(poorRaw.roomN).toBeGreaterThan(poorRaw.roomK); // 0-turn room bouncers counted in roomN!
    expect(poorRaw.survive5K).toBe(0); // Inherited turns excluded!
    expect(poorRaw.favK).toBe(0);
    expect(goodRaw.rawTalkUsers).toBe(16);
    expect(goodRaw.deep20K).toBeGreaterThan(14);
    expect(goodRaw.stardustK).toBeGreaterThan(14);

    // Publishing a second 'published' version on poorCard halves prior-version veteran talkN (0.5x discount)
    await client.query('SAVEPOINT ver_discount');
    await client.query(
      `INSERT INTO app_core.character_versions(character_id, audience, created_at)
       VALUES ($1, 'published', to_timestamp($2 / 1000.0)),
              ($1, 'published', to_timestamp($3 / 1000.0))`,
      [poorCard, now - 30 * 24 * hour, now - 1 * 24 * hour]
    );
    const discountedRaw = (
      await computeRawCardQualityV2Stats(db, DEFAULT_LOBBY_QUALITY_V2_CONFIG)
    ).find((r) => r.characterId === poorCard)!;
    expect(discountedRaw.talkN).toBeCloseTo(poorRaw.talkN * 0.5, 4);
    await client.query('ROLLBACK TO SAVEPOINT ver_discount');

    const v2Scores = computeQualityV2Scores(rawV2, DEFAULT_LOBBY_QUALITY_V2_CONFIG);
    await persistQualityV2Scores(db, v2Scores, DEFAULT_LOBBY_QUALITY_V2_CONFIG);

    const storedPoor = (
      await client.query(
        `SELECT quality_version, score::float8 AS score, score_sd::float8 AS score_sd,
                n_eff::float8 AS n_eff, below_median_prob::float8 AS below_prob,
                trusted_score, trusted_sample_size, trusted_at
         FROM features.lobby_ranking_scores WHERE character_id = $1`,
        [poorCard]
      )
    ).rows[0];
    expect(storedPoor.quality_version).toBe(QUALIFIED_V2_QUALITY_VERSION);
    expect(storedPoor.trusted_score).toBeNull();
    expect(storedPoor.trusted_sample_size).toBeNull();
    expect(storedPoor.trusted_at).toBeNull();
    expect(storedPoor.n_eff).toBeGreaterThanOrEqual(8);
    expect(storedPoor.score).toBeLessThan(30);
    // Calibrated bounded-unit-v2 posterior SD stays in realistic [4, 13] range rather than inflated 25+
    expect(storedPoor.score_sd).toBeGreaterThan(4);
    expect(storedPoor.score_sd).toBeLessThan(13);
    expect(storedPoor.below_prob).toBeGreaterThanOrEqual(0.85);

    // 1. Extreme content collapse (depth_score < 18, content_score < 26, n_c = 16 >= 10) enters 'fast' channel immediately on Week 1!
    let candidateRow = (
      await client.query(
        `SELECT current_week_low, prev_week_low, has_new_evidence, is_elimination_candidate,
                content_score::float8 AS content_score, elimination_channel
         FROM analytics.lobby_elimination_candidates WHERE character_id = $1`,
        [poorCard]
      )
    ).rows[0];
    expect(candidateRow.current_week_low).toBe(true);
    expect(candidateRow.prev_week_low).toBe(false);
    expect(candidateRow.content_score).toBeLessThan(26);
    expect(candidateRow.elimination_channel).toBe('fast');
    expect(candidateRow.is_elimination_candidate).toBe(true);

    // 1b. If n_c < 10 (e.g. n_c = 8), fast channel withholds immediate elimination and keeps card in 'watch'
    await client.query(`UPDATE features.lobby_ranking_scores SET n_c = 8 WHERE character_id = $1`, [
      poorCard,
    ]);
    candidateRow = (
      await client.query(
        `SELECT is_elimination_candidate, elimination_channel
         FROM analytics.lobby_elimination_candidates WHERE character_id = $1`,
        [poorCard]
      )
    ).rows[0];
    expect(candidateRow).toEqual({
      is_elimination_candidate: false,
      elimination_channel: 'watch',
    });

    // 2. Moderate low-quality card (18 <= depth_score < 42, n_c = 13 < 15) uses the widened 'slow' channel:
    //    Week 1 only -> stays in 'watch' (is_elimination_candidate = false)
    await client.query(
      `UPDATE features.lobby_ranking_scores
       SET n_c = 13, depth_score = 26, value_score = 20, score = 31
       WHERE character_id = $1`,
      [poorCard]
    );
    candidateRow = (
      await client.query(
        `SELECT is_elimination_candidate, elimination_channel
         FROM analytics.lobby_elimination_candidates WHERE character_id = $1`,
        [poorCard]
      )
    ).rows[0];
    expect(candidateRow).toEqual({
      is_elimination_candidate: false,
      elimination_channel: 'watch',
    });

    // Insert previous week snapshot with SAME cumulative_vet_evidence (n_c = 13 < 15) -> still 'watch'
    await client.query(
      `INSERT INTO features.lobby_quality_weekly_snapshots (
         week_start_date, character_id, n_c, n_eff, exposure_n_eff, cumulative_vet_evidence,
         score, score_sd, attraction_score, depth_score, value_score,
         below_median_prob, is_low_candidate, is_unattended, anchor_version
       )
       SELECT week_start_date - 7, character_id, 13, n_eff, exposure_n_eff, cumulative_vet_evidence,
              31, score_sd, attraction_score, 26, 20,
              below_median_prob, true, is_unattended, anchor_version
       FROM features.lobby_quality_weekly_snapshots WHERE character_id = $1`,
      [poorCard]
    );
    candidateRow = (
      await client.query(
        `SELECT has_new_evidence, is_elimination_candidate, elimination_channel
         FROM analytics.lobby_elimination_candidates WHERE character_id = $1`,
        [poorCard]
      )
    ).rows[0];
    expect(candidateRow).toEqual({
      has_new_evidence: false,
      is_elimination_candidate: false,
      elimination_channel: 'watch',
    });

    // Fresh veteran evidence arrives between Week 1 and Week 2 -> graduates to 'slow' channel!
    await client.query(
      `UPDATE features.lobby_quality_weekly_snapshots
       SET cumulative_vet_evidence = cumulative_vet_evidence - 2
       WHERE character_id = $1 AND week_start_date < date_trunc('week', (now() AT TIME ZONE 'Asia/Shanghai'))::date`,
      [poorCard]
    );
    candidateRow = (
      await client.query(
        `SELECT current_week_low, prev_week_low, has_new_evidence, is_elimination_candidate, elimination_channel
         FROM analytics.lobby_elimination_candidates WHERE character_id = $1`,
        [poorCard]
      )
    ).rows[0];
    expect(candidateRow).toEqual({
      current_week_low: true,
      prev_week_low: true,
      has_new_evidence: true,
      is_elimination_candidate: true,
      elimination_channel: 'slow',
    });

    // Also verify admin.validate_lobby_ranking_params accepts quality_v2 and rejects bad stage weights
    await client.query(`SELECT admin.validate_lobby_ranking_params($1::jsonb)`, [
      JSON.stringify({ ...params, quality_v2: DEFAULT_LOBBY_QUALITY_V2_CONFIG }),
    ]);
    await client.query('SAVEPOINT bad_qv2');
    await expect(
      client.query(`SELECT admin.validate_lobby_ranking_params($1::jsonb)`, [
        JSON.stringify({
          ...params,
          quality_v2: { ...DEFAULT_LOBBY_QUALITY_V2_CONFIG, attraction_weight: 0.9 },
        }),
      ])
    ).rejects.toThrow('stage weights must sum to 1');
    await client.query('ROLLBACK TO SAVEPOINT bad_qv2');
  });
});
