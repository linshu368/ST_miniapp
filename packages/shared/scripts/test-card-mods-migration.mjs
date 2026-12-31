// 20261231_card_mods.sql 的场景：内存里的真 PostgreSQL，不联网、不读部署凭据。数据全是虚构的。
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';

const db = new PGlite();
const file = async (path) =>
  (await readFile(new URL(`../migrations/${path}`, import.meta.url), 'utf8')).replace(
    /^\\.*$/gm,
    ''
  );
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const [author, player, other] = [1, 2, 3].map(id);
const [card, card2, plain] = [11, 12, 13].map(id);
const [chatA, chatB, chatC, branch, chatPlain] = [21, 22, 23, 24, 25].map(id);
const [mod, bound] = [31, 32].map(id);

const content = (title, system = '系统') => ({
  schema_version: 1,
  info: { title, summary: '介绍', tags: ['文风'] },
  prompt: { system_prompt: system },
  display: { recommended_model: '', custom_css: '' },
});
const facts = (system = 2) => ({
  system_chars: system,
  pre_chars: 0,
  post_chars: 0,
  world_book_chars: 0,
  world_book_count: 0,
  text_rule_count: 0,
  has_css: false,
  has_background_desktop: false,
  has_background_mobile: false,
  has_model_params: false,
});
const run = (sql, params) => db.query(sql, params);
const one = async (sql, params) => (await run(sql, params)).rows[0];
const mutate = (user, target, action, revision, payload = {}) =>
  run('SELECT app_core.mutate_card_mod($1,$2,$3,$4,$5)', [user, target, action, revision, payload]);
const scope = (user, target, value, session = null, max = 30) =>
  run('SELECT experience.set_card_mod_scope($1,$2,$3,$4,$5)', [user, target, value, session, max]);
const publish = (user, target, revision, visibility, extra = {}) =>
  mutate(user, target, 'publish', revision, {
    visibility,
    character_id: null,
    facts: facts(),
    ...extra,
  });
const enables = async (user = player) =>
  (
    await run(
      'SELECT scope, character_id, session_id FROM experience.card_mod_enables WHERE user_id=$1 ORDER BY enabled_at, session_id',
      [user]
    )
  ).rows.map(
    (row) =>
      row.scope +
      (row.session_id
        ? `:${row.session_id.slice(-2)}`
        : row.character_id
          ? `:${row.character_id.slice(-2)}`
          : '')
  );
const fails = async (task, code, text) => {
  await assert.rejects(task, (error) => error.code === code, text);
  console.log('ok:', text);
};
const ok = (actual, expected, text) => {
  assert.deepEqual(actual, expected, text);
  console.log('ok:', text);
};

try {
  await db.exec(await file('fixtures/advanced_cards_baseline.sql'));
  for (const name of [
    '20261228_advanced_cards',
    '20261228_advanced_cards_session_binding',
    '20261228_advanced_chat_settings',
  ])
    await db.exec(await file(`${name}.sql`));
  await assert.rejects(db.exec(await file('20261231_card_mods.sql')), /prerequisite/);
  await db.exec('ROLLBACK');
  await db.exec(await file('20261231_advanced_chat_world_book.sql'));
  const migration = await file('20261231_card_mods.sql');
  await db.exec(migration);
  await assert.rejects(db.exec(migration), /already exist/);
  await db.exec('ROLLBACK');
  console.log('ok: 缺前置和重跑都整份拒绝');

  for (const user of [author, player, other])
    await run('INSERT INTO app_core.users(id) VALUES ($1)', [user]);
  for (const [target, format] of [
    [card, 'advanced'],
    [card2, 'advanced'],
    [plain, 'simple'],
  ]) {
    await run("INSERT INTO app_core.characters(id,name) VALUES ($1,'卡')", [target]);
    await run('UPDATE app_core.character_listings SET enabled=true WHERE character_id=$1', [
      target,
    ]);
    await run(
      `INSERT INTO app_core.character_creations(character_id,owner_user_id,draft,draft_runtime,card_format,state,visibility,approved_revision,published_revision)
       VALUES ($1,$2,'{}','{}',$3,'ready','public',1,1)`,
      [target, author, format]
    );
    for (const user of [player, other])
      await run(
        'INSERT INTO app_core.character_access_grants(user_id,character_id) VALUES ($1,$2)',
        [user, target]
      );
  }
  // 会话触发器要发布好的版本才放行，与这里无关，直接关掉
  await db.exec('SET session_replication_role = replica');
  for (const [session, target] of [
    [chatA, card],
    [chatB, card],
    [chatC, card2],
    [chatPlain, plain],
  ])
    await run('INSERT INTO experience.chat_sessions(id,user_id,character_id) VALUES ($1,$2,$3)', [
      session,
      player,
      target,
    ]);
  await db.exec('SET session_replication_role = origin; SET ROLE service_role');

  // ── 作者
  await mutate(author, mod, 'create', null, { content: content('') });
  await mutate(author, mod, 'create', null, { content: content('别的') });
  ok(
    await one(
      'SELECT revision, content_detail->$$info$$->>$$title$$ AS t FROM app_core.card_mods WHERE id=$1',
      [mod]
    ),
    { revision: 1, t: '' },
    '重复新建不覆盖'
  );
  await fails(
    () => mutate(other, mod, 'create', null, { content: content('抢') }),
    'P0404',
    '别人的编号建不了'
  );
  await fails(() => publish(author, mod, 1, 'public'), '23514', '没名称不能发布');
  await mutate(author, mod, 'save', 1, { content: content('海雾') });
  await mutate(author, mod, 'save', 1, { content: content('海雾') });
  await fails(
    () => mutate(author, mod, 'save', 1, { content: content('旧稿') }),
    'P0409',
    '重试算成功，旧修订改别的被拒'
  );
  await fails(
    () => mutate(other, mod, 'save', 2, { content: content('x') }),
    'P0404',
    '别人不能改'
  );
  await fails(() => scope(author, mod, 'global'), 'P0404', '草稿自己也开不了');
  await publish(author, mod, 2, 'private');
  await fails(() => scope(player, mod, 'global'), 'P0404', '私有的别人开不了');
  await publish(author, mod, 2, 'public');
  await publish(author, mod, 2, 'public');
  ok(
    (await one('SELECT count(*)::int AS n FROM app_core.card_mod_versions WHERE mod_id=$1', [mod]))
      .n,
    1,
    '内容没变不产生新版本'
  );
  await fails(
    () => mutate(author, mod, 'publish', 2, { visibility: 'open', facts: facts() }),
    '22023',
    '可见性只有两种'
  );

  // ── 换范围
  await scope(player, mod, 'session', chatA);
  await scope(player, mod, 'session', chatB);
  await scope(player, mod, 'session', chatA);
  ok(await enables(), ['session:21', 'session:22'], '几段对话可以各自开着，重复点不变');
  await scope(player, mod, 'character', chatA);
  ok(await enables(), ['character:11'], '设为本作品清掉这张卡各段对话的');
  await scope(player, mod, 'session', chatC);
  ok(await enables(), ['character:11', 'session:23'], '别的卡上的不动');
  await scope(player, mod, 'session', chatB);
  ok(await enables(), ['session:23', 'session:22'], '本作品换成本对话');
  await scope(player, mod, 'global');
  ok(await enables(), ['global'], '设为全局清掉其他所有');
  await scope(player, mod, null, chatA);
  ok(await enables(), [], '在对话里停用全局的');
  ok(
    (await one('SELECT count(*)::int AS n FROM experience.user_card_mods WHERE mod_id=$1', [mod]))
      .n,
    1,
    '用过只记一次'
  );
  await scope(author, mod, 'global');
  ok(
    (await one('SELECT count(*)::int AS n FROM experience.user_card_mods WHERE mod_id=$1', [mod]))
      .n,
    1,
    '作者自己用不算'
  );
  await fails(() => scope(player, mod, 'session'), '22023', '本对话要带对话');
  await fails(() => scope(other, mod, 'session', chatA), 'P0002', '别人的对话不行');
  await fails(() => scope(player, mod, 'session', chatPlain), 'P0002', '纯文本卡的对话不行');

  // ── 专用于一张卡
  await mutate(author, bound, 'create', null, { content: content('专用') });
  await fails(
    () => publish(author, bound, 1, 'public', { character_id: plain }),
    'P0405',
    '不能专用于纯文本卡'
  );
  await publish(author, bound, 1, 'public', { character_id: card });
  await fails(() => scope(player, bound, 'global'), '22023', '专用的不能全局');
  await fails(() => scope(player, bound, 'character', chatC), '22023', '专用的不能用在别的卡上');
  await scope(player, bound, 'session', chatA);
  await fails(() => scope(player, mod, 'global', chatA, 1), 'P0413', '超过数量上限');
  ok(await enables(), ['session:21'], '超过上限时什么都没改');

  // ── 作者收回以后
  await scope(player, mod, 'session', chatA);
  const shared = (
    await one('SELECT shared_version_id AS v FROM app_core.card_mods WHERE id=$1', [mod])
  ).v;
  await mutate(author, mod, 'save', 2, { content: content('海雾', '改成私有以后写的') });
  await publish(author, mod, 3, 'private');
  const after = await one(
    'SELECT shared_version_id AS s, published_version_id AS p FROM app_core.card_mods WHERE id=$1',
    [mod]
  );
  ok([after.s === shared, after.p === shared], [true, false], '转私有后再改，别人手里的不变');
  await mutate(author, mod, 'delete', null);
  await mutate(author, mod, 'delete', null);
  await scope(player, mod, 'character', chatA);
  ok(await enables(), ['session:21', 'character:11'], '作者删了，用过的人还能换范围');
  await fails(() => scope(other, mod, 'global'), 'P0404', '没用过的人开不了');
  await run('SELECT experience.drop_card_mod($1,$2)', [player, mod]);
  await fails(() => scope(player, mod, 'global'), 'P0404', '移出以后也开不了了');
  await fails(
    () => mutate(author, mod, 'save', 3, { content: content('x') }),
    'P0404',
    '删除后不能再改'
  );

  // ── 取舍和开分支
  const choices = { pick: { custom_css: 'none' }, skip: {}, order: {} };
  await run('SELECT experience.save_advanced_chat_mod_choices($1,$2,$3)', [player, chatA, choices]);
  await fails(
    () =>
      run('SELECT experience.save_advanced_chat_mod_choices($1,$2,$3)', [other, chatA, choices]),
    'P0002',
    '别人改不了取舍'
  );
  await db.exec(
    'RESET ROLE; ALTER TABLE experience.chat_sessions DISABLE TRIGGER USER; ALTER TABLE experience.chat_sessions ENABLE TRIGGER inherit_advanced_chat_settings'
  );
  await run(
    'INSERT INTO experience.chat_sessions(id,user_id,character_id,branch_source_session_id) VALUES ($1,$2,$3,$4)',
    [branch, player, card, chatA]
  );
  ok(await enables(), ['session:21', 'session:24'], '分支带上本对话的 MOD');
  ok(
    (
      await one(
        'SELECT choices_detail AS c FROM experience.advanced_chat_mod_choices WHERE session_id=$1',
        [branch]
      )
    ).c,
    choices,
    '分支带上取舍'
  );

  // ── 权限、上限
  for (const table of [
    'app_core.card_mods',
    'app_core.card_mod_versions',
    'experience.user_card_mods',
    'experience.card_mod_enables',
    'experience.advanced_chat_mod_choices',
  ]) {
    await db.exec('SET ROLE authenticated');
    await assert.rejects(run(`SELECT 1 FROM ${table}`), { code: '42501' });
    await db.exec('SET ROLE service_role');
    await run(`SELECT 1 FROM ${table} LIMIT 1`);
    await assert.rejects(run(`DELETE FROM ${table}`), { code: '42501' });
  }
  console.log('ok: 登录用户读不到，后端只能读、写只走函数');
  for (let n = 0; n < 50; n += 1)
    await mutate(other, id(1000 + n), 'create', null, { content: content('') });
  await fails(
    () => mutate(other, id(2000), 'create', null, { content: content('') }),
    'P0429',
    '一小时最多新建 50 个'
  );
  await mutate(other, id(1000), 'create', null, { content: content('') });
  console.log('PASS: card mods migration');
} finally {
  await db.close();
}
