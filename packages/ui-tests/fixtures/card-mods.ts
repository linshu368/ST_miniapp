import {
  CARD_MOD_LIMITS,
  CARD_MOD_TOO_LONG,
  CARD_MOD_TOO_MANY,
  type ActiveCardMod,
  type AdvancedModelParams,
  type AdvancedTextRule,
  type CardMod,
  type CardModChoices,
  type CardModContent,
  type CardModField,
  type CardModItem,
  CardModMarketQuerySchema,
  type CardModScope,
  CreateCardModSchema,
  AssistCardModSchema,
  PublishCardModSchema,
  PutCardModChoicesSchema,
  SaveCardModSchema,
  SetCardModScopeSchema,
  cardModChars,
  cardModFacts,
  cardModPublishProblem,
  emptyCardModChoices,
  emptyCardModContent,
  resolveCardMods,
} from '@miniapp/shared';
import { AdvancedCardFailure } from './advanced-card.js';

/** MOD 的本地预览：取舍规则直接用 shared 的，只有存取是假的。真实的 SQL 由 backend 的 card-mods.pg.test.ts 覆盖。 */
interface StoredMod {
  mod: CardMod;
  mine: boolean;
  author: string;
  /** 正在用的内容；草稿是 null */
  live: CardModContent | null;
  used: number;
  active: number;
  sharedAt: number;
  deleted: boolean;
}
interface Enable {
  id: string;
  scope: CardModScope;
  characterId: string | null;
  sessionId: string | null;
}
interface ChatPlace {
  id: string;
  character_id: string;
}

const seedId = (n: number) => `50000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
export const MOD_SEEDS = { slow: seedId(1), stars: seedId(2), night: seedId(3), calm: seedId(4) };

function seedContent(title: string, summary: string, change: (draft: CardModContent) => void) {
  const content = emptyCardModContent();
  Object.assign(content.info, { title, summary });
  change(content);
  return content;
}
const stripStars: AdvancedTextRule = {
  id: 'stars',
  name: '去掉星号',
  enabled: true,
  kind: 'replace',
  target: ['ai'],
  layer: 'display',
  pattern: '\\*',
  replacement: '',
  dialect: '',
  flags: '',
  first_only: false,
};

const failure = (status: number, code: string, message: string) =>
  new AdvancedCardFailure(status, code, message);

export function createCardModFixture(cardName: (id: string) => string | undefined) {
  const mods = new Map<string, StoredMod>();
  const owned = new Set<string>();
  let enables: Enable[] = [];
  const choices = new Map<string, CardModChoices>();
  const stamp = () => new Date().toISOString();

  function seed(id: string, content: CardModContent, author: string, used: number, active: number) {
    const mod: CardMod = {
      id,
      revision: 1,
      state: 'ready',
      unpublished_changes: false,
      visibility: 'public',
      character: null,
      content,
      image_urls: {},
      created_at: stamp(),
      updated_at: stamp(),
    };
    mods.set(id, {
      mod,
      mine: false,
      author,
      live: content,
      used,
      active,
      sharedAt: used,
      deleted: false,
    });
  }
  function reset() {
    mods.clear();
    owned.clear();
    choices.clear();
    enables = [];
    seed(
      MOD_SEEDS.slow,
      seedContent('慢一点', '把节奏放慢，多写动作和环境，少替玩家做决定。', (draft) => {
        draft.info.tags = ['文风'];
        draft.prompt.system_prompt = '节奏放慢，一次只推进一小步。';
      }),
      '海边的人',
      1_280,
      960
    );
    seed(
      MOD_SEEDS.stars,
      seedContent('去掉星号', '把动作外面的星号去掉，旧消息也一起变干净。', (draft) => {
        draft.info.tags = ['排版'];
        draft.prompt.text_rules = [stripStars];
      }),
      '小满',
      860,
      700
    );
    seed(
      MOD_SEEDS.night,
      seedContent('夜航蓝', '深蓝色的气泡和细边框，晚上看不刺眼。', (draft) => {
        draft.info.tags = ['外观'];
        draft.display.custom_css =
          '.bd-ai-msg{background:rgb(16 38 66);color:rgb(214 228 245);border-color:rgb(64 104 150)}';
      }),
      '小满',
      430,
      215
    );
    seed(
      MOD_SEEDS.calm,
      seedContent('稳一点', '调低随机性，长剧情不容易跑偏。', (draft) => {
        draft.info.tags = ['参数'];
        draft.prompt.model_params = { ...draft.prompt.model_params, temperature: 0.6 };
      }),
      '',
      90,
      80
    );
  }
  reset();

  const contentOf = ({ mine, live, mod }: StoredMod) => (mine ? (live ?? mod.content) : live!);
  function itemOf(stored: StoredMod): CardModItem {
    const { mod, mine, author, used, active } = stored;
    const content = contentOf(stored);
    return {
      id: mod.id,
      title: content.info.title,
      summary: content.info.summary,
      tags: content.info.tags,
      recommended_model: content.display.recommended_model,
      author_name: mine ? '我' : author,
      mine,
      owned: mine || owned.has(mod.id),
      state: mod.state,
      unpublished_changes: mine && mod.unpublished_changes,
      visibility: mod.visibility,
      character: mod.character,
      facts: cardModFacts(content),
      used_count: used + (owned.has(mod.id) ? 1 : 0),
      active_count: active + (enables.some(({ id }) => id === mod.id) ? 1 : 0),
    };
  }
  const covers = (enable: Enable, place: ChatPlace | undefined) =>
    enable.scope === 'global' ||
    (place !== undefined &&
      (enable.scope === 'character'
        ? enable.characterId === place.character_id
        : enable.sessionId === place.id));
  const activeIn = (place: ChatPlace | undefined): ActiveCardMod[] =>
    enables
      .filter((enable) => covers(enable, place))
      .flatMap((enable) => {
        const stored = mods.get(enable.id);
        if (!stored || (stored.deleted && stored.mine)) return [];
        return [{ ...itemOf(stored), scope: enable.scope, enabled_at: stamp() }];
      });
  const activeData = (place: ChatPlace | undefined) => ({
    items: activeIn(place),
    choices: (place && choices.get(place.id)) ?? emptyCardModChoices(),
  });

  function market(params: URLSearchParams) {
    const query = CardModMarketQuerySchema.parse(Object.fromEntries(params));
    const listed = [...mods.values()].filter(
      ({ mod, deleted, live }) => mod.visibility === 'public' && live && !deleted
    );
    const ofKind = (kind: 'general' | 'card') =>
      listed.filter(({ mod }) =>
        kind === 'card' ? mod.character?.id === query.character_id : !mod.character
      );
    const word = query.q.toLowerCase();
    const has = (item: CardModItem) => {
      const { facts } = item;
      switch (query.has) {
        case 'world_book':
          return facts.world_book_count > 0;
        case 'model_params':
          return facts.has_model_params;
        case 'custom_css':
          return facts.has_css;
        case 'background':
          return facts.has_background_desktop || facts.has_background_mobile;
        case 'text_rules':
          return facts.text_rule_count > 0;
        default:
          return true;
      }
    };
    const rank = ({ id, facts, used_count, active_count }: CardModItem) =>
      ({
        score: active_count,
        newest: mods.get(id)!.sharedAt,
        used: used_count,
        kept: used_count ? active_count / used_count : 0,
        size: cardModChars(facts),
      })[query.sort];
    const items = ofKind(query.kind)
      .map(itemOf)
      .filter(
        (item) =>
          [item.title, item.summary, item.author_name, ...item.tags]
            .join(' ')
            .toLowerCase()
            .includes(word) &&
          has(item) &&
          (!query.tag || item.tags.includes(query.tag))
      )
      .sort((a, b) => rank(b) - rank(a));
    return {
      items,
      page: 1,
      has_more: false,
      counts: { general: ofKind('general').length, card: ofKind('card').length },
      tags: [...new Set(ofKind(query.kind).flatMap((stored) => contentOf(stored).info.tags))],
    };
  }

  function setScope(id: string, body: unknown, sessions: ChatPlace[]) {
    const { scope, session_id } = SetCardModScopeSchema.parse(body);
    const place = sessions.find((session) => session.id === session_id);
    const stored = mods.get(id);
    if (!stored || (scope && (!stored.live || (stored.deleted && !owned.has(id)))))
      return failure(404, 'NOT_FOUND', '这个 MOD 已经用不了了');
    enables = enables.filter(
      (enable) =>
        enable.id !== id ||
        !(
          scope === 'global' ||
          covers(enable, place) ||
          (scope === 'character' && enable.characterId === place?.character_id)
        )
    );
    if (scope) {
      if (activeIn(place).length >= CARD_MOD_LIMITS.active)
        return failure(409, CARD_MOD_TOO_MANY, '开得太多了，先停用几个');
      enables.push({
        id,
        scope,
        characterId: scope === 'global' ? null : place!.character_id,
        sessionId: scope === 'session' ? place!.id : null,
      });
      if (!stored.mine) owned.add(id);
    }
    return activeData(place);
  }

  function publish(stored: StoredMod, body: unknown) {
    const { mod } = stored;
    const { expected_revision, visibility, character_id } = PublishCardModSchema.parse(body);
    if (expected_revision !== mod.revision)
      return failure(409, 'CONFLICT', '这个 MOD 在别处改过，请重新加载');
    const problem = cardModPublishProblem(mod.content);
    if (problem === '字数') return failure(413, CARD_MOD_TOO_LONG, '超过 3 万字，删短后才能发布');
    if (problem) return failure(400, 'MISSING_FIELDS', `请先填写${problem}`);
    Object.assign(mod, {
      state: 'ready',
      unpublished_changes: false,
      visibility,
      character: character_id && { id: character_id, name: cardName(character_id) ?? '' },
    });
    stored.live = mod.content;
    if (visibility === 'public') stored.sharedAt ||= Date.now();
    return { mod };
  }

  function author(method: string, id: string, action: string | undefined, body: unknown) {
    const stored = mods.get(id);
    if (!stored?.mine || stored.deleted) return failure(404, 'NOT_FOUND', '这个 MOD 已经用不了了');
    if (action === 'publish') return publish(stored, body);
    if (method === 'DELETE') {
      stored.deleted = true;
      stored.mod.visibility = 'private';
      return {};
    }
    if (method === 'PATCH') {
      const { expected_revision, content } = SaveCardModSchema.parse(body);
      if (expected_revision !== stored.mod.revision)
        return failure(409, 'CONFLICT', '这个 MOD 在别处改过，请重新加载');
      const { state, visibility } = stored.mod;
      // 私有的存了就生效
      const live = state === 'ready' && visibility === 'private' && !cardModPublishProblem(content);
      if (live) stored.live = content;
      stored.mod = {
        ...stored.mod,
        content,
        unpublished_changes: state === 'ready' && !live,
        revision: expected_revision + 1,
        updated_at: stamp(),
      };
    }
    return { mod: stored.mod };
  }

  /** 不是 MOD 的接口返回 undefined。 */
  function handle(
    method: string,
    path: string,
    params: URLSearchParams,
    body: unknown,
    sessions: ChatPlace[]
  ): unknown {
    const chosen = path.match(/^\/api\/v1\/conversations\/([^/]+)\/mod-choices$/);
    if (chosen) {
      const saved = PutCardModChoicesSchema.parse(body).choices;
      choices.set(chosen[1]!, saved);
      return { choices: saved };
    }
    if (!path.startsWith('/api/card-mods')) return undefined;
    const place = sessions.find(({ id }) => id === params.get('session_id'));
    if (path === '/api/card-mods/market') return market(params);
    if (path === '/api/card-mods/active') return activeData(place);
    if (path === '/api/card-mods/library') {
      const list = [...mods.values()].reverse();
      return {
        items: [
          ...list.filter(({ mine, deleted }) => mine && !deleted),
          ...list.filter(({ mine, mod }) => !mine && owned.has(mod.id)),
        ].map(itemOf),
      };
    }
    if (path === '/api/card-mods/image-transfers')
      return failure(422, 'ADVANCED_IMAGE_UNAVAILABLE', '这张图片没能存下来，请换一张');
    if (path === '/api/card-mods/assist') return assist(body);
    if (path === '/api/card-mods') return create(body);
    const match = path.match(/^\/api\/card-mods\/(library\/)?([^/]+)(?:\/(scope|publish))?$/);
    if (!match) return failure(404, 'NOT_FOUND', '没有这个接口');
    const [, library, id, action] = match;
    if (library) {
      owned.delete(id!);
      enables = enables.filter((enable) => enable.id !== id);
      return {};
    }
    return action === 'scope' ? setScope(id!, body, sessions) : author(method, id!, action, body);
  }

  /** 真的由模型写；这里从头写的放前后两处，接着说的加在后置里 */
  function assist(body: unknown) {
    const { ask, current } = AssistCardModSchema.parse(body);
    if (ask.includes('写不了'))
      return failure(422, 'CARD_MOD_ASSIST_REFUSED', '这个写不了，换个别的效果吧');
    if (Object.values(current).some((text) => text.trim()))
      return { title: '', ...current, post_prompt: `${current.post_prompt}\n${ask}。`.trim() };
    return {
      title: '慢一点',
      system_prompt: `一次只推进一小步。\n${ask}。`,
      pre_prompt: '',
      post_prompt: '结尾停在角色的动作上。',
    };
  }

  function create(body: unknown) {
    const { id, content = emptyCardModContent() } = CreateCardModSchema.parse(body);
    if (!mods.has(id))
      mods.set(id, {
        mod: {
          id,
          revision: 1,
          state: 'draft',
          unpublished_changes: false,
          visibility: 'private',
          character: null,
          content,
          image_urls: {},
          created_at: stamp(),
          updated_at: stamp(),
        },
        mine: true,
        author: '我',
        live: null,
        used: 0,
        active: 0,
        sharedAt: 0,
        deleted: false,
      });
    return { mod: mods.get(id)!.mod };
  }

  /** 对话页要显示的 MOD 那一层，和后端 readCardModDisplay 一致 */
  function displayIn(place: ChatPlace) {
    const active = activeIn(place);
    const saved = choices.get(place.id) ?? emptyCardModChoices();
    const usedFor = (field: CardModField): CardModContent[] =>
      resolveCardMods(active, saved, field).used.map(({ id }) => contentOf(mods.get(id)!));
    const params: AdvancedModelParams | null =
      usedFor('model_params')[0]?.prompt.model_params ?? null;
    return {
      count: active.length,
      css: usedFor('custom_css')[0]?.display.custom_css ?? '',
      background: Boolean(usedFor('background_mobile').length),
      rules: usedFor('text_rules').flatMap(({ prompt }) => prompt.text_rules),
      params,
    };
  }

  return { handle, displayIn, reset };
}
