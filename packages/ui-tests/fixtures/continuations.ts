import { randomUUID } from 'node:crypto';
import {
  ActivateProsePresetRequestSchema,
  AdoptContinuationSettingRequestSchema,
  CONTINUATION_BADGE_TAP_LIMIT,
  CONTINUATION_RESHARE_OWN_TURNS,
  PROSE_PRESET_MAX_COUNT,
  PublishContinuationRequestSchema,
  SaveProsePresetRequestSchema,
  STATUS_BAR_EXAMPLES,
  UpdateContinuationRequestSchema,
  type AdoptContinuationSettingData,
  type CharacterDetail,
  type ChatMessage,
  type ChatSession,
  type ContinuationDetail,
  type ContinuationSettingsView,
  type ContinuationSummary,
  type ConversationContinuationShare,
  type MyContinuationSummary,
  type ProsePreset,
  type PublishContinuationRequest,
  type UserGenerationConfig,
} from '@miniapp/shared';

/**
 * 续章：分享、详情、接手、「TA 还这样玩」、管理和文风偏好多套。人物与剧情均为虚构。
 * 接手照常走「新建会话」接口；15% 入账、名字替换、轮数口径由数据库测试和 TEST 接口核对，这里不证明。
 */
export const LONG_DEFAULT_TITLE = '雾港灯塔守夜人与迷途的信使 · 第 61 轮';

export const CONTINUATION_IDS = {
  /** 别人分享的，基于「林间旅人」 */
  shared: 'c1000000-0000-4000-8000-000000000001',
  second: 'c1000000-0000-4000-8000-000000000002',
  /** 自己分享的 */
  mine: 'c1000000-0000-4000-8000-000000000003',
  preset: 'c2000000-0000-4000-8000-000000000001',
} as const;

const BASE_ID = '10000000-0000-4000-8000-000000000001';
const chat = `/chat/${BASE_ID}?session=20000000-0000-4000-8000-000000000001&from=discover`;

export const CONTINUATION_SCENARIOS = {
  continuation: {
    label: '续章',
    description: '聊到 44 轮可以分享；底卡、搜索、作者空间都有别人的续章，能接着玩',
    path: chat,
  },
  'continuation-short': {
    label: '续章 · 轮数不够',
    description: '聊到 37 轮，点分享图标提示「再聊 3 轮就能分享」',
    path: chat,
  },
  'continuation-publish-error': {
    label: '续章 · 发布失败',
    description: '第一次发布返回 503，填好的内容还在，再点一次成功',
    path: chat,
  },
} as const;
export type ContinuationScenario = keyof typeof CONTINUATION_SCENARIOS;
export const isContinuationScenario = (scenario: string): scenario is ContinuationScenario =>
  Object.hasOwn(CONTINUATION_SCENARIOS, scenario);
export const continuationTurnCount = (scenario: ContinuationScenario) =>
  scenario === 'continuation-short' ? 37 : 44;

/** 最后一轮回复里写上分享者的名字：预览应标成「对方的名字」。 */
export function nameSharerInLastTurn(messages: ChatMessage[]) {
  const last = messages.at(-1);
  if (last) last.content = '旅人回头看了一眼：「预览体验官，跟紧我。」';
}

/** 预览里需要返回错误码的情况（server 按 status/code 回写）。 */
export class ContinuationFailure {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly message: string
  ) {}
}

const SETTINGS: ContinuationSettingsView = {
  card: {
    character_notes: '旅人左手有一道旧伤，天冷会疼。',
    persona: { name: '{{user}}', description: '离家三年的植物学者，随身带着标本册。' },
    status_bar_detail: STATUS_BAR_EXAMPLES[0]!.template,
    memory_request: '着重记录两个人的约定。',
  },
  play: {
    reply_styles: { 'style-dialogue': true },
    word_count: '300-500',
    drive_mode: 'plot',
    narrative_person: 'third',
    prose: '句子短一点，多写声音和光线。',
  },
};

/** 分享预览给的是分享者自己的原文，名字发布时才换成 {{user}}。 */
const SHARER_SETTINGS: ContinuationSettingsView = {
  ...SETTINGS,
  card: { ...SETTINGS.card, persona: { ...SETTINGS.card.persona!, name: '预览体验官' } },
};

const TURNS = [
  ['「前面就是山谷了吗？」', '「还有半天。」旅人把水壶递给 {{user}}，指节在晨光里泛白。'],
  ['我接过水壶，看了看他的手。', '他把左手往袖子里缩了缩。「旧伤，不碍事。」'],
  ['「等到了山谷，让我看看。」', '旅人没有答话，只把脚步放慢了些，好让 {{user}} 跟上。'],
  ['我翻开标本册，夹进一片银杏。', '「第四十八片。」他记得比 {{user}} 还清楚。'],
] as const;

type Context = {
  api: string;
  scenario: string;
  characters: CharacterDetail[];
  config: UserGenerationConfig;
  coverUrl: (id: string) => string | null;
};

export function createContinuationFixture() {
  let mine: MyContinuationSummary[] = [];
  let taps = 0;
  let publishFailed = false;
  let publishes: PublishContinuationRequest[] = [];
  let presets: ProsePreset[] = [];
  const forked = new Set<string>();

  const summary = (
    api: string,
    id: string,
    name: string,
    turns: number,
    tone: number
  ): ContinuationSummary => ({
    id,
    name,
    description: '两个人快走到山谷了，{{user}} 发现他一直藏着左手的伤。',
    avatar_url: `${api}/assets/scene.svg?tone=${tone}`,
    personality_tags: ['冒险'],
    author_name: '远山',
    is_featured: false,
    kind: 'continuation',
    continuation: {
      base_character_id: BASE_ID,
      base_character_name: '林间旅人',
      story_turns: turns,
    },
  });
  const others = (api: string) => [
    summary(api, CONTINUATION_IDS.shared, '山谷前最后一夜', 48, 1),
    summary(api, CONTINUATION_IDS.second, '林间旅人 · 第 126 轮', 126, 2),
  ];
  const all = (context: Context) =>
    isContinuationScenario(context.scenario) ? others(context.api) : [];

  const share = (scenario: ContinuationScenario): ConversationContinuationShare => {
    const turns = continuationTurnCount(scenario);
    const remaining = Math.max(0, 40 - turns);
    return {
      story_turns: turns,
      own_turns: turns,
      can_share: remaining === 0,
      reason: remaining ? 'turns_not_enough' : null,
      remaining_turns: remaining,
      show_badge: taps < CONTINUATION_BADGE_TAP_LIMIT,
    };
  };

  function detailOf(id: string, context: Context): CharacterDetail | null {
    const own = mine.find((item) => item.id === id);
    const item = own ?? all(context).find((entry) => entry.id === id);
    if (!item) return null;
    const detail: ContinuationDetail = {
      base_character: {
        id: BASE_ID,
        name: '林间旅人',
        avatar_url: `${context.api}/assets/scene.svg?tone=0`,
        available: true,
      },
      sharer_name: item.author_name,
      story_turns: item.continuation.story_turns,
      exposed_turns: 4,
      status: own?.status ?? 'public',
      is_sharer: Boolean(own),
      recommended_model_id: 'preview-light',
      memory_bar: {
        version: 1,
        covered_turn: 45,
        summary: '{{user}} 在林间遇到旅人，两个人结伴去找山谷。',
        milestones: [{ turn: 30, text: '旅人第一次说起自己的过去' }],
        records: [
          {
            from_turn: 40,
            to_turn: 45,
            tier: 'near',
            text: '{{user}} 发现旅人左手有旧伤，约好到了山谷再看。',
          },
        ],
      },
      status_text: '【旅人】\n好感：72/100\n关系：同伴',
      turns: TURNS.map(([user, assistant], index) => ({
        turn_index: 45 + index,
        user_input: user,
        assistant_reply: assistant,
        postprocess_version: null,
        rich_reply_metadata: null,
      })),
      settings: SETTINGS,
    };
    return {
      ...item,
      greeting: '',
      creator_notes: '',
      is_owner: Boolean(own),
      continuation_detail: detail,
    };
  }

  function publish(body: unknown, context: Context) {
    const parsed = PublishContinuationRequestSchema.safeParse(body);
    if (!parsed.success) return new ContinuationFailure(400, 'BAD_REQUEST', '请求无效');
    if (context.scenario === 'continuation-publish-error' && !publishFailed) {
      publishFailed = true;
      return new ContinuationFailure(503, 'SERVICE_UNAVAILABLE', '暂时不可用');
    }
    const cover = context.coverUrl(parsed.data.cover_asset_id);
    if (!cover) return new ContinuationFailure(400, 'CONTINUATION_COVER_REQUIRED', '先换封面');
    publishes.push(parsed.data);
    const item: MyContinuationSummary = {
      ...summary(
        context.api,
        randomUUID(),
        parsed.data.title || '林间旅人 · 第 44 轮',
        continuationTurnCount('continuation'),
        1
      ),
      description: parsed.data.description ?? '',
      avatar_url: cover,
      author_name: '预览体验官',
      status: 'public',
      fork_count: 0,
      earned_credits: 0,
      created_at: new Date().toISOString(),
      telegram_link: null,
    };
    mine.unshift(item);
    return { continuation: item, telegram_link: null };
  }

  function adopt(body: unknown, id: string, config: UserGenerationConfig) {
    const { key } = AdoptContinuationSettingRequestSchema.parse(body);
    const { play } = SETTINGS;
    let data: AdoptContinuationSettingData;
    switch (key) {
      case 'reply_styles':
        data = { key, previous: { ...config.pref_reply_styles } };
        config.pref_reply_styles = { ...config.pref_reply_styles, ...play.reply_styles };
        break;
      case 'word_count':
        data = { key, previous: config.pref_word_count };
        Object.assign(config, { pref_word_count: play.word_count });
        break;
      case 'drive_mode':
        data = { key, previous: config.pref_drive_mode ?? null };
        Object.assign(config, { pref_drive_mode: play.drive_mode });
        break;
      case 'narrative_person':
        data = { key, previous: config.pref_narrative_person ?? null };
        Object.assign(config, { pref_narrative_person: play.narrative_person });
        break;
      case 'prose': {
        const active = presets.find((preset) => preset.is_active);
        data = { key, previous: { active_preset_id: active?.id ?? null } };
        presets.push({
          id: randomUUID(),
          name: '山谷前最后一夜',
          instructions: play.prose!,
          is_active: false,
          source_continuation_id: id,
        });
        activate(presets.at(-1)!.id, config);
      }
    }
    return data;
  }

  function activate(id: string | null, config: UserGenerationConfig) {
    presets = presets.map((preset) => ({ ...preset, is_active: preset.id === id }));
    config.pref_custom_instructions =
      presets.find((preset) => preset.is_active)?.instructions ?? null;
  }

  function handlePresets(
    method: string,
    path: string,
    body: unknown,
    config: UserGenerationConfig
  ) {
    const match = /^\/api\/v1\/prose-presets(?:\/([^/]+))?$/.exec(path);
    if (!match) return undefined;
    const id = match[1];
    if (method === 'GET') return { presets };
    if (id === 'activate') {
      activate(ActivateProsePresetRequestSchema.parse(body).preset_id, config);
      return { presets };
    }
    if (method === 'DELETE') {
      const wasActive = presets.find((preset) => preset.id === id)?.is_active;
      presets = presets.filter((preset) => preset.id !== id);
      if (wasActive) activate(null, config);
      return { presets };
    }
    const input = SaveProsePresetRequestSchema.parse(body);
    if (id) {
      const preset = presets.find((item) => item.id === id);
      if (!preset) return new ContinuationFailure(404, 'PROSE_PRESET_NOT_FOUND', '这套不在了');
      Object.assign(preset, { name: input.name, instructions: input.instructions });
      if (preset.is_active) activate(preset.id, config);
      return { preset };
    }
    if (presets.length >= PROSE_PRESET_MAX_COUNT)
      return new ContinuationFailure(409, 'PROSE_PRESET_LIMIT', '最多 10 套');
    const preset: ProsePreset = {
      id: randomUUID(),
      name: input.name,
      instructions: input.instructions,
      is_active: false,
      source_continuation_id: null,
    };
    presets.push(preset);
    if (input.activate) activate(preset.id, config);
    return { preset: presets.at(-1)! };
  }

  function handleMine(method: string, path: string, body: unknown, context: Context) {
    if (path === '/api/creator/continuations' && method === 'GET') return { continuations: mine };
    const match = /^\/api\/creator\/continuations\/([^/]+)(?:\/(withdraw|republish))?$/.exec(path);
    if (!match) return undefined;
    const item = mine.find((entry) => entry.id === match[1]);
    if (!item) return new ContinuationFailure(404, 'CONTINUATION_UNAVAILABLE', '续章不在了');
    if (match[2]) item.status = match[2] === 'withdraw' ? 'withdrawn' : 'public';
    else {
      const input = UpdateContinuationRequestSchema.parse(body);
      if (input.title !== undefined) item.name = input.title;
      if (input.description !== undefined) item.description = input.description;
      if (input.cover_asset_id)
        item.avatar_url = context.coverUrl(input.cover_asset_id) ?? item.avatar_url;
    }
    return { continuation: item };
  }

  return {
    reset(scenario: string, api: string, config: UserGenerationConfig) {
      taps = 0;
      publishFailed = false;
      publishes = [];
      forked.clear();
      presets = [];
      mine = [];
      if (!isContinuationScenario(scenario)) return;
      mine = [
        {
          // 默认标题「底卡名 · 第 N 轮」不受 20 字限制：只改别的项时不能被它拦住。
          ...summary(api, CONTINUATION_IDS.mine, LONG_DEFAULT_TITLE, 61, 0),
          author_name: '预览体验官',
          status: 'public',
          fork_count: 12,
          earned_credits: 386,
          created_at: new Date().toISOString(),
          telegram_link: null,
        },
      ];
      presets = [
        {
          id: CONTINUATION_IDS.preset,
          name: '我的文风',
          instructions: '多写动作，少写心理。',
          is_active: false,
          source_continuation_id: null,
        },
      ];
      activate(CONTINUATION_IDS.preset, config);
    },
    state: () => ({ taps, publishes, forked: [...forked], presets, mine }),
    detailOf,
    /** GET /api/v1/conversations/:id 首页里的分享条件；普通场景不返回，顶栏没有分享图标 */
    shareOf(scenario: string, session: ChatSession): ConversationContinuationShare | null {
      if (!isContinuationScenario(scenario)) return null;
      if (session.character_id === BASE_ID) return share(scenario);
      if (!forked.has(session.character_id)) return null;
      return {
        ...share(scenario),
        story_turns: 48,
        own_turns: 0,
        can_share: false,
        reason: 'own_turns_not_enough',
        remaining_turns: CONTINUATION_RESHARE_OWN_TURNS,
      };
    },
    /** 接手：公开的 4 轮带 inherited 标记进新会话，没有开场白 */
    fork(sessionId: string, id: string, templates: { user: ChatMessage; assistant: ChatMessage }) {
      forked.add(id);
      return TURNS.flatMap(([user, assistant], index) => {
        const common = { session_id: sessionId, turn_index: 45 + index, inherited: true };
        return [
          { ...templates.user, ...common, id: randomUUID(), content: user },
          { ...templates.assistant, ...common, id: randomUUID(), content: assistant },
        ];
      });
    },
    handle(
      method: string,
      path: string,
      url: URL,
      body: unknown,
      context: Context
    ): unknown | undefined {
      const own = handleMine(method, path, body, context);
      if (own !== undefined) return own;
      const preset = handlePresets(method, path, body, context.config);
      if (preset !== undefined) return preset;
      if (path === '/api/continuations/badge-tap' && method === 'POST') {
        taps += 1;
        return { show_badge: taps < CONTINUATION_BADGE_TAP_LIMIT };
      }
      if (path === '/api/continuations' && method === 'GET') {
        const q = url.searchParams.get('q') ?? '';
        const items = all(context).filter((item) =>
          `${item.name}${item.continuation.base_character_name}${item.author_name}`.includes(q)
        );
        if (url.searchParams.get('sort') === 'new') items.reverse();
        return { continuations: items };
      }
      const list = /^\/api\/characters\/([^/]+)\/continuations$/.exec(path);
      if (list && method === 'GET') {
        const items = list[1] === BASE_ID ? all(context) : [];
        if (url.searchParams.get('sort') === 'new') items.reverse();
        return { total: items.length, continuations: items, has_more: false };
      }
      if (/^\/api\/creators\/[^/]+\/continuations$/.test(path) && method === 'GET')
        return { continuations: all(context), page: 1, has_more: false };
      const adopting = /^\/api\/continuations\/([^/]+)\/adopt$/.exec(path);
      if (adopting && method === 'POST') return adopt(body, adopting[1]!, context.config);
      if (!isContinuationScenario(context.scenario)) return undefined;
      if (/^\/api\/v1\/conversations\/[^/]+\/continuation-preview$/.test(path))
        return {
          share: share(context.scenario),
          default_title: '林间旅人 · 第 44 轮',
          base_cover_url: `${context.api}/assets/scene.svg?tone=0`,
          settings: SHARER_SETTINGS,
          recommended_model_id: 'preview-light',
          sharer_names: ['预览体验官'],
        };
      if (/^\/api\/v1\/conversations\/[^/]+\/continuations$/.test(path) && method === 'POST')
        return publish(body, context);
      return undefined;
    },
  };
}
