import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { PrismaClient } from '@prisma/client';
import { EXP_DIRECT_ROOM_20261229_KEY } from '@miniapp/shared';
import { Client } from 'pg';
import pino from 'pino';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// 一次性的本地库，绝不读应用配置或远程连接串。
const shared = vi.hoisted(() => ({ query: vi.fn(), head: vi.fn(), config: vi.fn() }));
vi.mock('../../lib/db.js', () => ({ prisma: { $queryRaw: shared.query } }));
vi.mock('./recommendation.js', () => ({ getNewUserFixedHeadIds: shared.head }));
vi.mock('../../platform/runtime-config.js', () => ({ fetchRuntimeConfigEntry: shared.config }));
import { refreshLobbyBoards } from './board-refresh.js';
import {
  clearLobbyBoardScoreCache,
  computeLobbyBoardStats,
  loadLobbyBoardScores,
} from './board-stats.js';

const container = `st-lobby-board-${process.pid}-${randomUUID().slice(0, 8)}`;
const events: string[] = [];
const log = pino({}, { write: (line: string) => void events.push(JSON.parse(line).event) });
let client: Client;
let db: PrismaClient;

const docker = (...args: string[]) =>
  execFileSync('docker', args, { encoding: 'utf8', timeout: 30_000 }).trim();
const migration = (name: string) =>
  readFileSync(new URL(`../../../../shared/migrations/${name}`, import.meta.url), 'utf8');

beforeAll(async () => {
  docker(
    ...['run', '-d', '--rm', '--name', container, '-p', '127.0.0.1::5432'],
    ...['-e', 'POSTGRES_HOST_AUTH_METHOD=trust', 'postgres:17']
  );
  const port = Number(docker('port', container, '5432/tcp').split(':').at(-1));
  const connectionString = `postgresql://postgres@127.0.0.1:${port}/postgres`;
  for (let attempt = 0; attempt < 60 && !client; attempt += 1) {
    const candidate = new Client({ connectionString, connectionTimeoutMillis: 1000 });
    try {
      await candidate.connect();
      client = candidate;
    } catch {
      await candidate.end().catch(() => undefined);
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  }
  if (!client) throw new Error('Disposable Postgres did not become ready');
  await client.query(`
    CREATE SCHEMA experience; CREATE SCHEMA app_core; CREATE SCHEMA features;
    CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN;
    CREATE TABLE app_core.users(id uuid PRIMARY KEY, created_at timestamptz NOT NULL);
    CREATE TABLE app_core.characters(
      id uuid PRIMARY KEY, is_test boolean NOT NULL DEFAULT false,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TABLE app_core.character_listings(
      character_id uuid PRIMARY KEY REFERENCES app_core.characters(id) ON DELETE CASCADE,
      enabled boolean NOT NULL DEFAULT true, archived_at timestamptz, last_listed_at timestamptz
    );
    CREATE TABLE app_core.character_creations(
      character_id uuid PRIMARY KEY, owner_user_id uuid, state text, visibility text,
      approved_revision int, card_format text NOT NULL DEFAULT 'simple'
    );
    CREATE TABLE app_core.character_continuations(
      character_id uuid PRIMARY KEY, base_character_id uuid, sharer_user_id uuid, status text
    );
    CREATE TABLE app_core.character_versions(
      character_id uuid NOT NULL, audience text NOT NULL, created_at timestamptz NOT NULL
    );
    CREATE TABLE experience.chat_sessions(
      id uuid PRIMARY KEY, branch_inherited_turns integer, creator_test boolean NOT NULL DEFAULT false
    );
    CREATE TABLE experience.continuation_seed_sessions(session_id uuid PRIMARY KEY);
    CREATE TABLE experience.chat_history(
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL, character_id uuid,
      session_id uuid, turn_index integer, created_at timestamptz NOT NULL, status text NOT NULL,
      user_input text NOT NULL DEFAULT '', assistant_reply text
    );
  `);
  const discovery = migration('20261222_continuations_app_core.sql').match(
    /CREATE OR REPLACE FUNCTION app_core\.can_discover_character[\s\S]+?\$function\$;/
  )?.[0];
  if (!discovery) throw new Error('Missing discovery predicate');
  // 函数引用自己，首次创建要先关掉函数体检查
  await client.query(`SET check_function_bodies = off; ${discovery} RESET check_function_bodies;`);
  const boards = migration('20261231_lobby_board_scores.sql');
  await client.query(boards);
  await client.query(boards);
  db = new PrismaClient({ datasources: { db: { url: connectionString } } });
}, 60_000);

beforeEach(async () => {
  await client.query(`TRUNCATE app_core.characters, app_core.users, app_core.character_creations,
    app_core.character_versions, experience.chat_sessions, experience.continuation_seed_sessions,
    experience.chat_history CASCADE`);
  events.length = 0;
  clearLobbyBoardScoreCache();
  shared.query.mockImplementation((...args: Parameters<PrismaClient['$queryRaw']>) =>
    db.$queryRaw(...args)
  );
  shared.head.mockResolvedValue([]);
  shared.config.mockResolvedValue(null);
});
afterAll(async () => {
  await db?.$disconnect();
  await client?.end();
  docker('rm', '-f', container);
});

async function card(options: { world?: boolean; owner?: string; openedDaysAgo?: number } = {}) {
  const id = randomUUID();
  await client.query('INSERT INTO app_core.characters(id) VALUES ($1)', [id]);
  await client.query(
    'INSERT INTO app_core.character_listings(character_id,last_listed_at) VALUES ($1,now())',
    [id]
  );
  if (options.world || options.owner)
    await client.query(
      `INSERT INTO app_core.character_creations VALUES ($1,$2,'ready','public',1,$3)`,
      [id, options.owner ?? null, options.world ? 'advanced' : 'simple']
    );
  if (options.openedDaysAgo !== undefined)
    await client.query(
      `INSERT INTO app_core.character_versions VALUES ($1,'published',now() - $2::int * interval '1 day')`,
      [id, options.openedDaysAgo]
    );
  return id;
}

async function user(registeredDaysAgo = 100) {
  const id = randomUUID();
  await client.query(
    `INSERT INTO app_core.users VALUES ($1, now() - $2::float8 * interval '1 day')`,
    [id, registeredDaysAgo]
  );
  return id;
}

interface ChatOptions {
  daysAgo?: number;
  inherited?: number;
  creatorTest?: boolean;
  seed?: boolean;
  status?: string;
  reply?: string;
}
async function chat(userId: string, cardId: string, turns: number, options: ChatOptions = {}) {
  const session = randomUUID();
  await client.query('INSERT INTO experience.chat_sessions VALUES ($1,$2,$3)', [
    session,
    options.inherited ?? null,
    options.creatorTest ?? false,
  ]);
  if (options.seed)
    await client.query('INSERT INTO experience.continuation_seed_sessions VALUES ($1)', [session]);
  // 每轮插两遍：同一轮重新生成不能算成两轮
  await client.query(
    `INSERT INTO experience.chat_history
      (user_id,character_id,session_id,turn_index,created_at,status,assistant_reply)
     SELECT $1,$2,$3,n,now() - $4::float8 * interval '1 day' - interval '1 minute',$5,$6
     FROM generate_series(1,$7::int) n, generate_series(1,2)`,
    [
      userId,
      cardId,
      session,
      options.daysAgo ?? 0,
      options.status ?? 'success',
      options.reply ?? 'synthetic',
      turns,
    ]
  );
}

const stat = async (cardId: string, board = 'weekly', placed: string[] = []) =>
  (await computeLobbyBoardStats(db, placed)).find(
    (row) => row.characterId === cardId && row.board === board
  );

describe('大厅榜单聚合（本地 PG17）', () => {
  it('按窗口分榜，聊满 5 轮、20 轮、隔天又来各算 1 分', async () => {
    const id = await card({ world: true, openedDaysAgo: 10 });
    await chat(await user(), id, 4);
    await chat(await user(), id, 5);
    const loyal = await user();
    await chat(loyal, id, 20);
    await chat(loyal, id, 1, { daysAgo: 2 });
    await chat(await user(), id, 5, { daysAgo: 5 });

    expect(await stat(id, 'daily')).toMatchObject({
      isWorld: true,
      people: 3,
      weight: 3,
      engagement: 4,
      engaged: 2,
    });
    expect(await stat(id, 'weekly')).toMatchObject({ people: 4, engagement: 5, engaged: 3 });
    expect((await stat(id, 'monthly'))!.ageDays).toBeCloseTo(10, 1);
  });

  it('作者自己聊的、试聊、续章种子、继承来的轮次、失败和空回复都不算', async () => {
    const owner = await user();
    const id = await card({ owner });
    await chat(owner, id, 9);
    await chat(await user(), id, 9, { creatorTest: true });
    await chat(await user(), id, 9, { seed: true });
    await chat(await user(), id, 9, { status: 'failed' });
    await chat(await user(), id, 9, { reply: '' });
    expect(await stat(id)).toBeUndefined();
    await chat(await user(), id, 9, { inherited: 5 });
    expect(await stat(id)).toMatchObject({ people: 1, engagement: 0 });
  });

  it('新用户的票打折，系统直接摆给他的卡几乎不算；按第一次聊的时候算新不新', async () => {
    const id = await card();
    await chat(await user(1), id, 5);
    expect((await stat(id))!.weight).toBeCloseTo(0.6);
    expect((await stat(id, 'weekly', [id]))!.weight).toBeCloseTo(0.1);

    const grownUp = await card();
    const veteran = await user(20);
    await chat(veteran, grownUp, 1, { daysAgo: 18 });
    await chat(veteran, grownUp, 5);
    expect((await stat(grownUp))!.weight).toBeCloseTo(0.6);
  });

  it('下架的卡不参与', async () => {
    const id = await card();
    await chat(await user(), id, 5);
    await client.query('UPDATE app_core.character_listings SET enabled=false');
    expect(await stat(id)).toBeUndefined();
  });
});

describe('大厅榜单刷新（本地 PG17）', () => {
  const popular = async () => {
    const id = await card();
    for (let i = 0; i < 8; i += 1) await chat(await user(), id, 6);
    return id;
  };

  it('整份重算并落表，3 小时内不重复跑，到点后换掉旧结果', async () => {
    const first = await popular();
    await refreshLobbyBoards(db, log);
    expect(events).toEqual(['lobby_board.completed']);
    expect([...(await loadLobbyBoardScores('daily')).keys()]).toEqual([first]);
    expect([...(await loadLobbyBoardScores('monthly')).keys()]).toEqual([first]);

    const second = await popular();
    await refreshLobbyBoards(db, log);
    expect(events).toHaveLength(1);

    await client.query(
      "UPDATE features.lobby_board_scores SET computed_at = now() - interval '3 hours'"
    );
    await client.query('DELETE FROM experience.chat_history WHERE character_id=$1', [first]);
    await refreshLobbyBoards(db, log);
    expect([...(await loadLobbyBoardScores('daily')).keys()]).toEqual([second]);
  });

  it('首页固定的卡和直进对话实验的落地卡都按「系统摆的」打折', async () => {
    const [head, landing, organic] = [await card(), await card(), await card()];
    for (const id of [head, landing, organic])
      for (let i = 0; i < 12; i += 1) await chat(await user(1), id, 6);
    shared.head.mockResolvedValue([head]);
    shared.config.mockResolvedValue({
      value: {
        [EXP_DIRECT_ROOM_20261229_KEY]: {
          enabled: true,
          eligible_since: null,
          split_bps: 5000,
          salt: 'v1',
          overrides: {},
          params: { control: {}, treatment: { enabled: true, character_ids: [landing] } },
        },
      },
    });
    await refreshLobbyBoards(db, log);
    expect([...(await loadLobbyBoardScores('weekly')).keys()]).toEqual([organic]);
  });

  it('聚合为空或出错都保留上一轮，错误不往外抛', async () => {
    const id = await popular();
    await refreshLobbyBoards(db, log);
    await client.query(
      "UPDATE features.lobby_board_scores SET computed_at = now() - interval '3 hours'"
    );
    await client.query('TRUNCATE experience.chat_history');
    await refreshLobbyBoards(db, log);
    shared.head.mockRejectedValue(new Error('synthetic'));
    await refreshLobbyBoards(db, log);
    expect(events).toEqual([
      'lobby_board.completed',
      'lobby_board.skipped_empty',
      'lobby_board.failed',
    ]);
    expect([...(await loadLobbyBoardScores('daily')).keys()]).toEqual([id]);
  });

  it('表只给服务端读写', async () => {
    const { rows } = await client.query(`SELECT relrowsecurity AS rls,
      has_table_privilege('authenticated',oid,'SELECT') AS authed,
      has_table_privilege('anon',oid,'SELECT') AS anon,
      has_table_privilege('service_role',oid,'INSERT') AS service
      FROM pg_class WHERE oid='features.lobby_board_scores'::regclass`);
    expect(rows).toEqual([{ rls: true, authed: false, anon: false, service: true }]);
  });
});
