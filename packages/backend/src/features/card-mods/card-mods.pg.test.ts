// 真 PostgreSQL（内存里的 PGlite）上跑迁移和这里的查询：替身测不出 SQL 对不对。数据全是虚构的。
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import type { Prisma } from '@prisma/client';
import {
  emptyCardModChoices,
  emptyCardModContent,
  type AdvancedWorldBookEntry,
  type CardModContent,
  type CardModMarketQuery,
} from '@miniapp/shared';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const pg = vi.hoisted(() => ({ db: null as unknown as PGlite }));
vi.mock('../../lib/db.js', () => ({
  queryRestShapedRows: async (query: Prisma.Sql) =>
    (
      await pg.db.query<{ row: unknown }>(
        `with q as (${query.text}) select to_jsonb(q) as row from q`,
        query.values
      )
    ).rows.map(({ row }) => row),
  callDbFunction: async (call: Prisma.Sql) => {
    try {
      const { rows } = await pg.db.query<{ result: unknown }>(
        `select ${call.text} as result`,
        call.values
      );
      return { data: rows[0]?.result ?? null, error: null };
    } catch (cause) {
      const { code, message } = cause as { code: string; message: string };
      return { data: null, error: { code, message, cause } };
    }
  },
}));
vi.mock('../creator/covers.js', () => ({
  hasCreatorCoverAsset: async () => true,
  resolveCreatorCoverUrl: async (id: string) => `https://img.test/${id}`,
}));

import {
  dropCardMod,
  readActiveCardMods,
  readCardModLibrary,
  readCardModMarket,
  saveCardModChoices,
  setCardModScope,
} from './catalog.js';
import {
  createCardMod,
  deleteCardMod,
  getCardMod,
  publishCardMod,
  readPublishableCardMod,
  saveCardMod,
} from './repository.js';
import { readCardModDisplay, readCardModPrompts } from './runtime.js';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const [author, player, other] = [id(1), id(2), id(3)];
const card = id(11);
const chat = id(21);
const [mist, look, onlyCard] = [id(31), id(32), id(33)];

const fogEntry: AdvancedWorldBookEntry = {
  name: '雾',
  content: '港口常年起雾',
  enabled: true,
  constant: true,
  keys: [],
  secondaryKeys: [],
  logic: 0,
  useRegex: false,
  triggerExpression: '',
  triggerAreas: [1],
  scanDepth: 0,
  probability: 100,
  insertionOrder: 0,
  insertionPositions: [1],
};
function content(title: string, change: (draft: CardModContent) => void): CardModContent {
  const draft = emptyCardModContent();
  draft.info.title = title;
  change(draft);
  return draft;
}
async function release(
  modId: string,
  draft: CardModContent,
  visibility: 'private' | 'public' = 'public',
  characterId: string | null = null
) {
  const { revision } = await createCardMod(modId, author, draft);
  const mod = await readPublishableCardMod(modId, author, revision);
  return publishCardMod({ mod, ownerId: author, visibility, characterId });
}
const market = (over: Partial<CardModMarketQuery> = {}) =>
  readCardModMarket(player, { kind: 'general', q: '', sort: 'score', page: 1, ...over });
const titles = (data: { items: { title: string }[] }) => data.items.map(({ title }) => title);
const enable = async (
  modId: string,
  scope: 'session' | 'character' | 'global' | null,
  userId = player
) => {
  await setCardModScope({ userId, modId, scope, sessionId: chat });
  // PGlite 的时钟只到毫秒，连着启用会撞在一起，先后就随机了：等它真的走过最近一次启用
  await vi.waitFor(async () => {
    const { rows } = await pg.db.query<{ passed: boolean }>(
      `SELECT coalesce(max(enabled_at) < date_trunc('milliseconds', clock_timestamp()), true) AS passed
         FROM experience.card_mod_enables`
    );
    expect(rows[0]!.passed).toBe(true);
  });
};

beforeAll(async () => {
  pg.db = new PGlite();
  const migration = async (name: string) =>
    pg.db.exec(
      (
        await readFile(
          new URL(`../../../../shared/migrations/${name}.sql`, import.meta.url),
          'utf8'
        )
      ).replace(/^\\.*$/gm, '')
    );
  for (const name of [
    'fixtures/advanced_cards_baseline',
    '20261228_advanced_cards',
    '20261228_advanced_cards_session_binding',
    '20261228_advanced_chat_settings',
    '20261231_advanced_chat_world_book',
    '20261231_card_mods',
  ])
    await migration(name);
  await pg.db.exec(`
    ALTER TABLE app_core.users ADD COLUMN display_name text, ADD COLUMN tg_first_name text;
    INSERT INTO app_core.users(id, display_name) VALUES
      ('${author}', '海边的人'), ('${player}', '玩家'), ('${other}', '路人');
    INSERT INTO app_core.characters(id, name) VALUES ('${card}', '雾港');
    INSERT INTO app_core.character_creations
      (character_id, owner_user_id, draft, draft_runtime, card_format, state, visibility)
      VALUES ('${card}', '${author}', '{}', '{}', 'advanced', 'ready', 'private');
    UPDATE app_core.character_listings SET enabled = true;
    SET session_replication_role = replica;
    INSERT INTO experience.chat_sessions(id, user_id, character_id) VALUES ('${chat}', '${player}', '${card}');
    SET session_replication_role = origin;`);

  await release(
    mist,
    content('海雾文风', (draft) => {
      draft.info.tags = ['文风', '100%'];
      draft.prompt.system_prompt = '写得慢一点';
      draft.prompt.world_book = [fogEntry];
    })
  );
  await release(
    look,
    content('夜航外观', (draft) => {
      draft.info.tags = ['外观'];
      draft.display.custom_css = '.a{color:red}';
      draft.display.background_mobile = 'asset:00000000-0000-4000-8000-0000000000aa';
      draft.prompt.model_params = { ...draft.prompt.model_params, temperature: 0.5 };
    })
  );
  await release(
    onlyCard,
    content('雾港专用', (draft) => {
      draft.prompt.post_prompt = '收在海浪声里';
    }),
    'public',
    card
  );
}, 60_000);
afterAll(() => pg.db.close());

describe('MOD 在真 PostgreSQL 上', () => {
  it('市场分通用和专用，搜索按字面找名称、标签和作者', async () => {
    const all = await market();
    expect(all.counts).toEqual({ general: 2, card: 0 });
    expect(all.tags.sort()).toEqual(['100%', '外观', '文风']);
    expect(all.items[0]).toMatchObject({ author_name: '海边的人', mine: false, owned: false });
    expect(titles(await market({ q: '海雾' }))).toEqual(['海雾文风']);
    expect(titles(await market({ q: '0%' }))).toEqual(['海雾文风']);
    expect(titles(await market({ q: '%' }))).toEqual(['海雾文风']);
    expect(titles(await market({ q: '海边' }))).toHaveLength(2);
    expect(titles(await market({ tag: '外观' }))).toEqual(['夜航外观']);
    const bound = await market({ kind: 'card', character_id: card });
    expect(bound.counts).toEqual({ general: 2, card: 1 });
    expect(bound.items).toMatchObject([
      { title: '雾港专用', character: { id: card, name: '雾港' } },
    ]);
  });

  it('每种排序和内容筛选都能跑', async () => {
    for (const sort of ['score', 'newest', 'used', 'kept', 'size'] as const)
      expect(titles(await market({ sort }))).toHaveLength(2);
    expect(titles(await market({ sort: 'size' }))[0]).toBe('海雾文风');
    const found = async (has: CardModMarketQuery['has']) => titles(await market({ has }));
    expect(await found('world_book')).toEqual(['海雾文风']);
    expect(await found('model_params')).toEqual(['夜航外观']);
    expect(await found('custom_css')).toEqual(['夜航外观']);
    expect(await found('background')).toEqual(['夜航外观']);
    expect(await found('text_rules')).toEqual([]);
  });

  it('启用后进每轮提示词和对话页，取舍马上生效', async () => {
    expect(await readCardModPrompts(chat, player)).toMatchObject({ count: 0 });
    await enable(mist, 'session');
    await enable(look, 'global');
    await enable(onlyCard, 'character');
    const active = await readActiveCardMods(player, chat);
    expect(active.items.map(({ title, scope }) => [title, scope])).toEqual([
      ['海雾文风', 'session'],
      ['夜航外观', 'global'],
      ['雾港专用', 'character'],
    ]);
    const { layer, count } = await readCardModPrompts(chat, player);
    expect(count).toBe(3);
    expect(layer).toMatchObject({
      system_prompt: ['写得慢一点'],
      post_prompt: ['收在海浪声里'],
      world_book: [{ content: '港口常年起雾' }],
      model_params: { temperature: 0.5 },
    });
    expect(await readCardModDisplay(chat, player)).toMatchObject({
      count: 3,
      custom_css: '.a{color:red}',
      background_desktop: '',
      background_mobile: 'asset:00000000-0000-4000-8000-0000000000aa',
      model_params: { temperature: 0.5 },
    });

    const choices = emptyCardModChoices();
    choices.pick.custom_css = 'none';
    choices.skip.system_prompt = [mist];
    await saveCardModChoices({ sessionId: chat, userId: player, choices });
    expect((await readActiveCardMods(player, chat)).choices).toEqual(choices);
    expect((await readCardModDisplay(chat, player)).custom_css).toBe('');
    expect((await readCardModPrompts(chat, player)).layer.system_prompt).toEqual([]);
    await saveCardModChoices({ sessionId: chat, userId: player, choices: emptyCardModChoices() });
    // 不带对话只看全局的
    expect(titles(await readActiveCardMods(player, undefined))).toEqual(['夜航外观']);
    expect(await readActiveCardMods(other, chat)).toEqual({
      items: [],
      choices: emptyCardModChoices(),
    });
    expect(await readCardModPrompts(chat, other)).toMatchObject({ count: 0 });
  });

  it('作者改了草稿不影响别人，发布以后别人自动用新版；转私有和删除都不收走', async () => {
    const draft = content('海雾文风', (next) => {
      next.prompt.system_prompt = '写得快一点';
    });
    const { revision } = await getCardMod(mist, author);
    const saved = await saveCardMod({
      id: mist,
      ownerId: author,
      expectedRevision: revision,
      content: draft,
    });
    const inChat = async () => (await readCardModPrompts(chat, player)).layer.system_prompt;
    expect(await inChat()).toEqual(['写得慢一点']);
    // 作者自己看得到「有改动没更新」，别人看不到
    const listed = async (userId: string) =>
      (await readCardModLibrary(userId)).items.find(({ id: modId }) => modId === mist);
    expect(saved.unpublished_changes).toBe(true);
    expect(await listed(author)).toMatchObject({ unpublished_changes: true });
    expect(await listed(player)).toMatchObject({ unpublished_changes: false });
    await publishCardMod({ mod: saved, ownerId: author, visibility: 'public', characterId: null });
    expect(await inChat()).toEqual(['写得快一点']);
    expect(await listed(author)).toMatchObject({ unpublished_changes: false });
    expect((await market({ q: '海雾' })).items[0]).toMatchObject({
      owned: true,
      used_count: 1,
      active_count: 1,
    });

    const secret = await saveCardMod({
      id: mist,
      ownerId: author,
      expectedRevision: saved.revision,
      content: content('海雾文风', (next) => {
        next.prompt.system_prompt = '只给自己看的';
      }),
    });
    await publishCardMod({
      mod: secret,
      ownerId: author,
      visibility: 'private',
      characterId: null,
    });
    expect(titles(await market({ q: '海雾' }))).toEqual([]);
    expect(await inChat()).toEqual(['写得快一点']);
    await deleteCardMod(mist, author);
    expect(await inChat()).toEqual(['写得快一点']);
    await expect(getCardMod(mist, author)).rejects.toMatchObject({ code: 'P0404' });
    expect(titles(await readCardModLibrary(player))).toContain('海雾文风');
    expect(titles(await readCardModLibrary(author))).not.toContain('海雾文风');
  });

  it('私有的存了就生效；还不能用的先留在草稿里；专用的卡没了也不会变成通用', async () => {
    const save = async (modId: string, system: string) => {
      const { revision } = await getCardMod(modId, player);
      return saveCardMod({
        id: modId,
        ownerId: player,
        expectedRevision: revision,
        content: content('自己用的', (draft) => {
          draft.prompt.system_prompt = system;
        }),
      });
    };
    const own = async (modId: string) => {
      const { revision } = await createCardMod(
        modId,
        player,
        content('自己用的', (draft) => {
          draft.prompt.system_prompt = '第一版';
        })
      );
      // 还没发布过的只是草稿，存多少次都不生效
      expect(await save(modId, '草稿')).toMatchObject({
        state: 'draft',
        unpublished_changes: false,
      });
      return readPublishableCardMod(modId, player, revision + 1);
    };
    const inChat = async () => (await readCardModPrompts(chat, player)).layer.system_prompt;
    const before = await inChat();
    await publishCardMod({
      mod: await own(id(50)),
      ownerId: player,
      visibility: 'private',
      characterId: null,
    });
    await enable(id(50), 'session');
    expect(await inChat()).toEqual([...before, '草稿']);
    expect(await save(id(50), '第二版')).toMatchObject({ unpublished_changes: false });
    expect(await inChat()).toEqual([...before, '第二版']);
    expect(await save(id(50), '字'.repeat(30_001))).toMatchObject({ unpublished_changes: true });
    expect(await inChat()).toEqual([...before, '第二版']);
    expect(await save(id(50), '第三版')).toMatchObject({ unpublished_changes: false });
    expect(await inChat()).toEqual([...before, '第三版']);
    await deleteCardMod(id(50), player);

    await own(id(51));
    await pg.db.exec(`
      SET session_replication_role = replica;
      UPDATE app_core.card_mods SET for_one_card = true, published_version_id =
        (SELECT id FROM app_core.card_mod_versions WHERE title = '海雾文风' ORDER BY id LIMIT 1) WHERE id = '${id(51)}';
      SET session_replication_role = origin;`);
    expect(await save(id(51), '第二版')).toMatchObject({ unpublished_changes: true });
    await deleteCardMod(id(51), player);
  });

  it('已拥有：自己做的带草稿，移出后各处一起停用', async () => {
    await createCardMod(
      id(40),
      author,
      content('', (draft) => {
        draft.prompt.pre_prompt = '草稿';
      })
    );
    expect((await readCardModLibrary(author)).items[0]).toMatchObject({
      state: 'draft',
      mine: true,
      facts: { pre_chars: 2 },
    });
    await dropCardMod(player, look);
    expect(titles(await readCardModLibrary(player)).sort()).toEqual(['海雾文风', '雾港专用']);
    expect(titles(await readActiveCardMods(player, chat))).not.toContain('夜航外观');
  });

  it('不能发布的都说得出原因', async () => {
    const publishable = async (modId: string, draft: CardModContent) => {
      const { revision } = await createCardMod(modId, author, draft);
      return readPublishableCardMod(modId, author, revision);
    };
    await expect(
      publishable(
        id(41),
        content('空的', () => undefined)
      )
    ).rejects.toMatchObject({ code: 'MISSING_FIELDS' });
    await expect(
      publishable(
        id(42),
        content('太长', (draft) => {
          draft.prompt.system_prompt = '字'.repeat(30_001);
        })
      )
    ).rejects.toMatchObject({ code: 'CARD_MOD_TOO_LONG' });
    await expect(readPublishableCardMod(look, author, 9)).rejects.toMatchObject({ code: 'P0409' });
    await expect(enable(id(42), 'session')).rejects.toMatchObject({ code: 'P0404' });
  });
});
