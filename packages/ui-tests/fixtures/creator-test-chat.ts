import {
  CREATOR_TEST_MAX_ROUNDS,
  CreatorTestTurnOptionsSchema,
  OpenCreatorTestSessionSchema,
  countCreatorTestRounds,
  creatorTestMissingFields,
  emptyCharacterDraft,
  type CharacterDetail,
  type CharacterDraft,
  type ChatMessage,
  type ChatSession,
  type CreatorCharacter,
  type CreatorTestTurnOptions,
  type OpenCreatorTestSessionData,
} from '@miniapp/shared';

/**
 * 角色卡试聊（作者调试）的本地预览：一张自己的私密卡，试聊会话就是 creator_test=true 的普通会话，
 * 发消息 / 重写 / 删消息照常走 server.ts 里已有的会话接口。卡与对话内容均为虚构。
 */
export const CREATOR_TEST_SCENARIOS = {
  'creator-test': {
    label: '角色卡试聊',
    description:
      '自己的私密卡「雾港来信」：编辑｜试聊、只列畅聊引擎、x/8 轮、改了设定提示、仅试聊的自定义',
  },
  'creator-test-full': {
    label: '角色卡试聊 · 满 8 轮',
    description: '同一张卡，这一段试聊已经聊满 8 轮：删一轮、清空重来都可撤销',
  },
} as const;

export type CreatorTestScenario = keyof typeof CREATOR_TEST_SCENARIOS;
export const isCreatorTestScenario = (value: string): value is CreatorTestScenario =>
  Object.hasOwn(CREATOR_TEST_SCENARIOS, value);

export const CREATOR_TEST_IDS = {
  card: '30000000-0000-4000-8000-0000000000e1',
} as const;

export class CreatorTestFailure {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly message: string
  ) {}
}

const CARD_DRAFT: CharacterDraft = {
  ...emptyCharacterDraft(),
  name: '雾港来信',
  description: '雾港邮局的夜班邮差，替收不到信的人把话带到。',
  opening: '（她把一封没贴邮票的信推到你面前）「这封，是寄给你的。」',
  background: '沈遥，雾港邮局的夜班邮差，说话慢，记性好，从不拆别人的信。',
  tags: ['温馨'],
};

type Templates = { greeting: ChatMessage; user: ChatMessage; assistant: ChatMessage };

type Context = {
  sessions: ChatSession[];
  messages: ChatMessage[];
  templates: () => Templates;
  baseSession: () => ChatSession;
  stamp: () => string;
  randomId: () => string;
};

export function createCreatorTestFixture() {
  let scenario = '';
  /** 「满 8 轮」只给第一次打开的那段；清空后新开的一段照常只有开场白。 */
  let fullSeeded = false;
  /** 每张卡最多一段活着的试聊（与后端唯一索引一致）。 */
  const live = new Map<string, string>();
  const opens: {
    character_id: string;
    restart: boolean;
    opening: string;
    background: string;
    preset_ids: string[];
  }[] = [];
  const turns: { session_id: string; options: CreatorTestTurnOptions }[] = [];

  function seedCard(
    creatorCards: Map<string, CreatorCharacter>,
    characters: CharacterDetail[],
    owner: string,
    stamp: () => string
  ) {
    if (!isCreatorTestScenario(scenario)) return;
    const sample = characters[0]!;
    creatorCards.set(CREATOR_TEST_IDS.card, {
      id: CREATOR_TEST_IDS.card,
      owner_user_id: owner,
      name: CARD_DRAFT.name,
      description: CARD_DRAFT.description,
      cover_asset_id: 'a4000000-0000-4000-8000-0000000000e1',
      cover_url: sample.avatar_url,
      tags: CARD_DRAFT.tags,
      draft: CARD_DRAFT,
      state: 'ready',
      visibility: 'private',
      review_status: 'not_submitted',
      review_message: null,
      revision: 1,
      submitted_revision: null,
      published_revision: 1,
      approved_revision: null,
      created_at: stamp(),
      updated_at: stamp(),
    });
    characters.push({
      ...sample,
      id: CREATOR_TEST_IDS.card,
      name: CARD_DRAFT.name,
      greeting: CARD_DRAFT.opening,
    });
  }

  function newSession(characterId: string, draft: CharacterDraft, ctx: Context) {
    const now = ctx.stamp();
    const session: ChatSession = {
      ...ctx.baseSession(),
      id: ctx.randomId(),
      character_id: characterId,
      title: draft.name,
      creator_test: true,
      branch: undefined,
      pinned_at: null,
      folder_id: null,
      message_count: 0,
      last_message_preview: null,
      last_message_at: now,
      created_at: now,
      updated_at: now,
    };
    ctx.sessions.push(session);
    const { greeting, user, assistant } = ctx.templates();
    ctx.messages.push({
      ...greeting,
      id: ctx.randomId(),
      session_id: session.id,
      content: draft.opening,
    });
    // 「满 8 轮」场景：第一次打开就带着聊满的一段，省掉用例里逐轮发送的时间
    if (scenario === 'creator-test-full' && !fullSeeded) {
      fullSeeded = true;
      for (let turn = 1; turn <= CREATOR_TEST_MAX_ROUNDS; turn += 1) {
        ctx.messages.push(
          {
            ...user,
            id: ctx.randomId(),
            session_id: session.id,
            turn_index: turn,
            content: `第${turn}句：信是谁寄的？`,
          },
          {
            ...assistant,
            id: ctx.randomId(),
            session_id: session.id,
            turn_index: turn,
            revision: 1,
            content: `第${turn}轮回复：沈遥把信封翻过来，只写着一个旧地址。`,
            status: 'complete',
            finish_reason: 'stop',
          }
        );
        session.message_count += 2;
      }
    }
    live.set(characterId, session.id);
    return session;
  }

  /** POST /api/creator/characters/:id/test-session；不是这个接口返回 undefined。 */
  function handleOpen(
    method: string,
    path: string,
    body: unknown,
    creatorCards: Map<string, CreatorCharacter>,
    ctx: Context
  ): OpenCreatorTestSessionData | CreatorTestFailure | undefined {
    const match = path.match(/^\/api\/creator\/characters\/([^/]+)\/test-session$/);
    if (!match || method !== 'POST') return undefined;
    const characterId = match[1]!;
    if (!creatorCards.has(characterId))
      return new CreatorTestFailure(404, 'NOT_FOUND', '角色不存在');
    const input = OpenCreatorTestSessionSchema.parse(body);
    const missing = creatorTestMissingFields(input.draft);
    if (missing.length)
      return new CreatorTestFailure(400, 'MISSING_FIELDS', `先写好${missing.join('和')}再试聊`);
    opens.push({
      character_id: characterId,
      restart: input.restart,
      opening: input.draft.opening,
      background: input.draft.background,
      preset_ids: input.draft.selectedPresetIds,
    });
    const currentId = live.get(characterId);
    const current = ctx.sessions.find((item) => item.id === currentId);
    if (current && !input.restart) {
      // 接着聊：卡内容换成这次的，开场白跟着最新快照
      current.title = input.draft.name;
      const opening = ctx.messages.find(
        (item) => item.session_id === current.id && item.turn_index === 0
      );
      if (opening) opening.content = input.draft.opening;
      return { session: current };
    }
    if (current) {
      // 从头再聊：旧的一段作废，读它返回 404
      const index = ctx.sessions.indexOf(current);
      ctx.sessions.splice(index, 1);
    }
    return { session: newSession(characterId, input.draft, ctx) };
  }

  /**
   * 发消息 / 重写前的检查，与后端口径一致：试聊会话满 8 轮拒绝新一句；普通会话不许带 creator_test。
   * 返回 null 表示放行。
   */
  function checkTurn(
    session: ChatSession,
    action: 'messages' | 'regenerate',
    body: unknown,
    visible: ChatMessage[]
  ): CreatorTestFailure | null {
    const raw =
      typeof body === 'object' && body !== null
        ? (body as Record<string, unknown>).creator_test
        : undefined;
    if (!session.creator_test)
      return raw === undefined
        ? null
        : new CreatorTestFailure(400, 'creator_test_not_allowed', '普通对话不能带试聊参数');
    const options = CreatorTestTurnOptionsSchema.parse(raw ?? {});
    if (action === 'messages' && countCreatorTestRounds(visible) >= CREATOR_TEST_MAX_ROUNDS)
      return new CreatorTestFailure(409, 'creator_test_round_limit', '这段试聊满 8 轮了');
    turns.push({ session_id: session.id, options });
    return null;
  }

  return {
    reset(next: string) {
      scenario = next;
      fullSeeded = false;
      live.clear();
      opens.length = 0;
      turns.length = 0;
    },
    seedCard,
    handleOpen,
    checkTurn,
    state: () => ({ opens, turns, live_session_ids: [...live.values()] }),
  };
}
