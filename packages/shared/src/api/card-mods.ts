/**
 * 大世界卡的可选 MOD：一小份提示词、世界书、文本规则、样式、背景和模型参数，玩家可以叠在任意一张大世界卡上。
 *
 * 内容直接从卡的定义里取栏目，结构也一样，所以编辑组件、拼提示词、图片校验都和卡共用一份。
 */
import { z } from 'zod';
import { ADVANCED_ASSIST_LIMITS } from './advanced-card-assist';
import type { CreatorVisibility } from './creator-characters';
import { CreatorVisibilitySchema } from './creator-characters';
import {
  AdvancedCardContentSchema,
  emptyAdvancedCardContent,
  type AdvancedCardContent,
} from './advanced-cards';

const { info, prompt, display } = AdvancedCardContentSchema.shape;

const MOD_INFO = { title: true, summary: true, tags: true } as const;
const MOD_PROMPT = {
  system_prompt: true,
  pre_prompt: true,
  post_prompt: true,
  world_book: true,
  world_book_groups: true,
  text_rules: true,
  model_params: true,
} as const;
const MOD_DISPLAY = {
  custom_css: true,
  background_desktop: true,
  background_mobile: true,
  recommended_model: true,
} as const;

/**
 * 卡的每个字段都要在这里表态：上面三张是 MOD 带的，下面写的是只属于卡、MOD 不带的。
 * 给卡加了字段而没写进来，这里就过不了类型检查。
 */
export const CARD_MOD_COVERAGE = {
  info: {
    ...MOD_INFO,
    language: true,
    target_audience: true,
    content_rating: true,
    content_warnings: true,
    author_notes: true,
  } satisfies Record<keyof AdvancedCardContent['info'], true>,
  prompt: {
    ...MOD_PROMPT,
    // 春水的 MOD 只有系统、前置、后置三种提示词
    jailbreak_enabled: true,
    jailbreak_prompt: true,
    output_format: true,
  } satisfies Record<keyof AdvancedCardContent['prompt'], true>,
  display: {
    ...MOD_DISPLAY,
    guide_html: true,
    css_compat_mode: true,
    origin: true,
    cover: true,
    openings: true,
    suggested_questions: true,
    shortcut_commands: true,
  } satisfies Record<keyof AdvancedCardContent['display'], true>,
};

export const CARD_MOD_LIMITS = {
  /** 发给模型的字数：三种提示词加世界书。只拦发布，草稿照存；运营批量导入的不受限 */
  chars: 30_000,
  summaryChars: 2_000,
  tags: 5,
  tagChars: 20,
  /** 一段对话里最多同时生效几个 */
  active: 30,
  searchChars: 60,
} as const;

export const CardModContentSchema = z
  .object({
    schema_version: z.literal(1),
    info: info.pick(MOD_INFO).extend({
      // 列表里整段下发，所以比卡的简介限得短
      summary: z.string().max(CARD_MOD_LIMITS.summaryChars),
      tags: z.array(z.string().max(CARD_MOD_LIMITS.tagChars)).max(CARD_MOD_LIMITS.tags),
    }),
    prompt: prompt.pick(MOD_PROMPT),
    display: display.pick(MOD_DISPLAY),
  })
  .strict();
export type CardModContent = z.infer<typeof CardModContentSchema>;

export function emptyCardModContent(): CardModContent {
  const card = emptyAdvancedCardContent();
  const { title, summary, tags } = card.info;
  const { system_prompt, pre_prompt, post_prompt } = card.prompt;
  const { world_book, world_book_groups, text_rules, model_params } = card.prompt;
  const { custom_css, background_desktop, background_mobile, recommended_model } = card.display;
  return {
    schema_version: 1,
    info: { title, summary, tags },
    prompt: {
      system_prompt,
      pre_prompt,
      post_prompt,
      world_book,
      world_book_groups,
      text_rules,
      model_params,
    },
    display: { custom_css, background_desktop, background_mobile, recommended_model },
  };
}

/** 九项内容。前四项同时只能用一个 MOD 的，后五项可以都用。 */
export const CARD_MOD_SINGLE_FIELDS = [
  'custom_css',
  'background_desktop',
  'background_mobile',
  'model_params',
] as const;
export const CARD_MOD_MULTI_FIELDS = [
  'system_prompt',
  'pre_prompt',
  'post_prompt',
  'world_book',
  'text_rules',
] as const;
export const CARD_MOD_FIELDS = [...CARD_MOD_SINGLE_FIELDS, ...CARD_MOD_MULTI_FIELDS] as const;
export type CardModSingleField = (typeof CARD_MOD_SINGLE_FIELDS)[number];
export type CardModMultiField = (typeof CARD_MOD_MULTI_FIELDS)[number];
export type CardModField = (typeof CARD_MOD_FIELDS)[number];

/** 列表要显示、排序和筛选的数字，发布时算好存成列。 */
export interface CardModFacts {
  system_chars: number;
  pre_chars: number;
  post_chars: number;
  world_book_chars: number;
  world_book_count: number;
  text_rule_count: number;
  has_css: boolean;
  has_background_desktop: boolean;
  has_background_mobile: boolean;
  has_model_params: boolean;
}

export const CARD_MOD_SCOPES = ['session', 'character', 'global'] as const;
export const CardModScopeSchema = z.enum(CARD_MOD_SCOPES);
export type CardModScope = z.infer<typeof CardModScopeSchema>;

const ModId = z.string().uuid();
const ModIds = z.array(ModId).max(200);
const MultiChoice = z
  .object({
    system_prompt: ModIds.optional(),
    pre_prompt: ModIds.optional(),
    post_prompt: ModIds.optional(),
    world_book: ModIds.optional(),
    text_rules: ModIds.optional(),
  })
  .strict();
const Picked = z.union([ModId, z.literal('none')]);
/** 玩家在一段对话里对九项内容做的取舍；没写的项用默认规则，见 resolveCardMods。 */
export const CardModChoicesSchema = z
  .object({
    /** 只能用一个的四项选了谁；none = 不用 */
    pick: z
      .object({
        custom_css: Picked.optional(),
        background_desktop: Picked.optional(),
        background_mobile: Picked.optional(),
        model_params: Picked.optional(),
      })
      .strict(),
    /** 可以都用的五项里去掉了谁 */
    skip: MultiChoice,
    /** 自己排过的先后；后来启用、不在里面的排在后面 */
    order: MultiChoice,
  })
  .strict();
export type CardModChoices = z.infer<typeof CardModChoicesSchema>;
export const emptyCardModChoices = (): CardModChoices => ({ pick: {}, skip: {}, order: {} });

/** 作者自己的一个 MOD；content 是草稿，别人用到的是最后一次公开的内容。 */
export interface CardMod {
  id: string;
  revision: number;
  /** ready = 至少发布过一次（公开或私有） */
  state: 'draft' | 'ready';
  /** 草稿和正在用的不一样：公开的还没点更新，私有的字数超了没能生效 */
  unpublished_changes: boolean;
  visibility: CreatorVisibility;
  /** 专用于哪张卡；null = 通用 */
  character: CardModCharacter | null;
  content: CardModContent;
  /** 同 AdvancedCard.image_urls */
  image_urls: Record<string, string>;
  created_at: string;
  updated_at: string;
}
export interface CardModCharacter {
  id: string;
  name: string;
}
export interface GetCardModData {
  mod: CardMod;
}

/** 列表里的一条 */
export interface CardModItem {
  id: string;
  title: string;
  summary: string;
  tags: string[];
  /** 作者推荐的模型编号；空串 = 没推荐。只提示 */
  recommended_model: string;
  /** 官方发布的是空串 */
  author_name: string;
  mine: boolean;
  /** 我做的，或者用过还没移出的 */
  owned: boolean;
  /** 草稿只有作者自己看得到 */
  state: 'draft' | 'ready';
  /** 只有自己做的才会是 true，同 CardMod */
  unpublished_changes: boolean;
  visibility: CreatorVisibility;
  character: CardModCharacter | null;
  facts: CardModFacts;
  /** 除作者外有多少人用过、还有多少人开着 */
  used_count: number;
  active_count: number;
}
export interface ActiveCardMod extends CardModItem {
  scope: CardModScope;
  enabled_at: string;
}

export const CARD_MOD_SORTS = ['score', 'newest', 'used', 'kept', 'size'] as const;
export type CardModSort = (typeof CARD_MOD_SORTS)[number];
export const CARD_MOD_CONTENT_FILTERS = [
  'world_book',
  'model_params',
  'custom_css',
  'background',
  'text_rules',
] as const;
export type CardModContentFilter = (typeof CARD_MOD_CONTENT_FILTERS)[number];

/** GET /api/card-mods/market。kind=card 时要带 character_id，只列这张卡专用的。 */
export const CardModMarketQuerySchema = z
  .object({
    kind: z.enum(['general', 'card']).default('general'),
    character_id: z.string().uuid().optional(),
    q: z.string().trim().max(CARD_MOD_LIMITS.searchChars).default(''),
    sort: z.enum(CARD_MOD_SORTS).default('score'),
    has: z.enum(CARD_MOD_CONTENT_FILTERS).optional(),
    tag: z.string().trim().max(CARD_MOD_LIMITS.tagChars).optional(),
    page: z.coerce.number().int().min(1).max(500).default(1),
  })
  .strict();
export type CardModMarketQuery = z.infer<typeof CardModMarketQuerySchema>;
export interface CardModMarketData {
  items: CardModItem[];
  page: number;
  has_more: boolean;
  /** 市场里一共有多少，不受搜索和筛选影响 */
  counts: { general: number; card: number };
  /** 用得最多的标签 */
  tags: string[];
}
/** GET /api/card-mods/library：我做的（含草稿）和用过的，新的在前。 */
export interface CardModLibraryData {
  items: CardModItem[];
}

/** GET /api/card-mods/active?session_id=：带会话是这段对话里生效的，不带只有全局的；先启用的在前。 */
export const CardModActiveQuerySchema = z
  .object({ session_id: z.string().uuid().optional() })
  .strict();
export interface CardModActiveData {
  items: ActiveCardMod[];
  choices: CardModChoices;
}
/** PUT /api/card-mods/:id/scope：换范围；null = 停用。本对话、本作品要带会话。返回同上。 */
export const SetCardModScopeSchema = z
  .object({
    scope: CardModScopeSchema.nullable(),
    session_id: z.string().uuid().optional(),
  })
  .strict()
  .refine(
    ({ scope, session_id }) => scope === null || scope === 'global' || session_id !== undefined,
    '缺少对话'
  );
export type SetCardModScopeRequest = z.infer<typeof SetCardModScopeSchema>;

/** PUT /api/v1/conversations/:id/mod-choices：整份替换。 */
export const PutCardModChoicesSchema = z.object({ choices: CardModChoicesSchema }).strict();
export type PutCardModChoicesRequest = z.infer<typeof PutCardModChoicesSchema>;
export interface PutCardModChoicesData {
  choices: CardModChoices;
}

/** POST /api/card-mods：id 由前端生成，重复提交得到同一个；content 用来复制一份。 */
export const CreateCardModSchema = z
  .object({ id: z.string().uuid(), content: CardModContentSchema.optional() })
  .strict();
export type CreateCardModRequest = z.infer<typeof CreateCardModSchema>;
/** PATCH /api/card-mods/:id：存草稿。公开的不影响正在用的人；私有的只有自己在用，存了就生效。 */
export const SaveCardModSchema = z
  .object({ expected_revision: z.number().int().positive(), content: CardModContentSchema })
  .strict();
export type SaveCardModRequest = z.infer<typeof SaveCardModSchema>;
/** POST /api/card-mods/:id/publish：把草稿变成正在用的内容。 */
export const PublishCardModSchema = z
  .object({
    expected_revision: z.number().int().positive(),
    visibility: CreatorVisibilitySchema,
    character_id: z.string().uuid().nullable(),
  })
  .strict();
export type PublishCardModRequest = z.infer<typeof PublishCardModSchema>;

const AssistAsk = z.string().trim().min(1).max(ADVANCED_ASSIST_LIMITS.askChars);
const AssistPrompt = z.string().max(CARD_MOD_LIMITS.chars);
/** POST /api/card-mods/assist：说一句，帮玩家写成三种提示词；只返回，不保存。 */
export const AssistCardModSchema = z
  .object({
    ask: AssistAsk,
    earlier: z.array(AssistAsk).max(ADVANCED_ASSIST_LIMITS.earlierAsks),
    /** 编辑器里此刻写着的 */
    current: z
      .object({ system_prompt: AssistPrompt, pre_prompt: AssistPrompt, post_prompt: AssistPrompt })
      .strict(),
  })
  .strict();
export type AssistCardModRequest = z.infer<typeof AssistCardModSchema>;
export type CardModPrompts = AssistCardModRequest['current'];
export interface AssistCardModData extends CardModPrompts {
  /** 帮着起的名字；在已有内容上改时是空串 */
  title: string;
}

export const CARD_MOD_ASSIST_REFUSED = 'CARD_MOD_ASSIST_REFUSED';
export const CARD_MOD_TOO_LONG = 'CARD_MOD_TOO_LONG';
export const CARD_MOD_BLOCKED = 'CARD_MOD_BLOCKED';
export const CARD_MOD_REVIEW_UNAVAILABLE = 'CARD_MOD_REVIEW_UNAVAILABLE';
export const CARD_MOD_TOO_MANY = 'CARD_MOD_TOO_MANY';

/** 运营平台「MOD 未成年内容拦截」里的公开前检查：换成别的检查后才关。 */
export const CARD_MOD_CONFIG_KEY = 'card_mod_config';
export const CardModConfigSchema = z.object({ public_review_enabled: z.boolean() }).strict();
export type CardModConfig = z.infer<typeof CardModConfigSchema>;
export const DEFAULT_CARD_MOD_CONFIG: CardModConfig = { public_review_enabled: true };
