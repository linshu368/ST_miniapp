/**
 * 高级创作（导入现成角色卡）的内容结构与接口。
 *
 * 字段名和取值沿用春水的叫法，世界书、文本规则的条目保留它的驼峰键名，方便和作者手里的原件对照；
 * 不认识的条目键原样保留（passthrough），以后补规则时不用让作者重新导入。
 */
import { z } from 'zod';
import type { CreatorVisibility } from './creator-characters';
import { CreatorVisibilitySchema } from './creator-characters';

/**
 * 大世界卡一轮最多写多久。世界书多的卡写得长，有的模型关不掉思考，普通聊天的 110 秒可能不够。
 * 前端断流、后端总时限和残留回收都要比它晚，见各处用到它的地方。
 */
export const ADVANCED_CHAT_TURN_LIMIT_MS = 180_000;

/** 只防误传和撑爆服务，远高于真卡（引导页约 14 万字）；超限明确拒绝，绝不截断作者内容。 */
export const ADVANCED_CARD_LIMITS = {
  /** 请求体（原始 JSON，不含 PNG 像素） */
  bodyBytes: 8 * 1024 * 1024,
  /** 转换后的内容总字符数 */
  contentChars: 2_000_000,
  textChars: 500_000,
  worldBook: 2_000,
  textRules: 1_000,
  patternChars: 5_000,
  openings: 50,
  worldBookGroups: 200,
  suggestedQuestions: 50,
  shortcutCommands: 100,
  tags: 100,
} as const;

/** other = 日历（RiliAI）的格式，见后端 convert/other.ts */
export const ADVANCED_IMPORT_SOURCES = ['chunshui', 'fengyue', 'other', 'tavern', 'blank'] as const;
export const AdvancedImportSourceSchema = z.enum(ADVANCED_IMPORT_SOURCES);
export type AdvancedImportSource = z.infer<typeof AdvancedImportSourceSchema>;

const LongText = z.string().max(ADVANCED_CARD_LIMITS.textChars);
const ShortText = z.string().max(500);
const Keywords = z.array(z.string().max(5_000)).max(1_000);

/** 触发区域：1 用户与 AI 的消息、2 系统提示词、3 仅用户、4 仅 AI；插入位置：1 系统、2 前置、3 后置。 */
export const AdvancedWorldBookEntrySchema = z
  .object({
    name: ShortText,
    content: LongText,
    enabled: z.boolean(),
    constant: z.boolean(),
    keys: Keywords,
    secondaryKeys: Keywords,
    /** 1 = 关键词要全部命中，其余 = 命中一个即可；对副关键词没有影响（春水实测） */
    logic: z.number().int().min(0).max(3),
    useRegex: z.boolean(),
    triggerExpression: z.string().max(5_000),
    triggerAreas: z.array(z.number().int().min(1).max(4)).max(4),
    /** 往回看几条消息；0 = 不限 */
    scanDepth: z.number().int().min(0).max(10_000),
    /** 0 按 100 处理（春水如此） */
    probability: z.number().min(0).max(100),
    insertionOrder: z.number(),
    insertionPositions: z.array(z.number().int().min(1).max(3)).max(3),
  })
  .passthrough();
export type AdvancedWorldBookEntry = z.infer<typeof AdvancedWorldBookEntrySchema>;

/** 世界书分组只用来整理条目，不影响触发；条目上用 categoryId 指过来（春水原名）。 */
export const AdvancedWorldBookGroupSchema = z
  .object({ id: z.string().max(100), name: ShortText })
  .passthrough();
export type AdvancedWorldBookGroup = z.infer<typeof AdvancedWorldBookGroupSchema>;

export const AdvancedTextRuleSchema = z
  .object({
    id: z.string().max(100),
    name: ShortText,
    enabled: z.boolean(),
    kind: z.string().max(40),
    target: z.array(z.enum(['ai', 'user'])).max(2),
    /** display 只改显示、prompt 只改发给模型、display_and_prompt 两者、persist 改写存储；映射规则没有 */
    layer: z.string().max(40),
    pattern: z.string().max(ADVANCED_CARD_LIMITS.patternChars),
    replacement: LongText,
    /** js = 浏览器的正则，修饰符在 flags；空 = 默认写法，见 rule-pattern.ts */
    dialect: z.string().max(20),
    flags: z.string().max(20),
    /** 只替换第一处；只用于默认写法 */
    first_only: z.boolean(),
  })
  .passthrough();
export type AdvancedTextRule = z.infer<typeof AdvancedTextRuleSchema>;

/** 点开场白 = 玩家说出 user，模型照常回一轮；ai 只在选择开场白的页面展示，不进提示词（春水实测）。 */
export const AdvancedOpeningSchema = z.object({ user: LongText, ai: LongText }).strict();
export type AdvancedOpening = z.infer<typeof AdvancedOpeningSchema>;

/** 点这条开场白后替玩家发出的话；只写了 AI 回复的，就发那段文字（春水实测）。空串 = 这条不能用 */
export const advancedOpeningText = ({ user, ai }: AdvancedOpening): string =>
  user.trim() ? user : ai.trim() ? ai : '';

/** 点了只把 command 填进输入框，不发送（春水实测）。 */
export const AdvancedShortcutSchema = z.object({ label: ShortText, command: LongText }).strict();
export type AdvancedShortcut = z.infer<typeof AdvancedShortcutSchema>;

export const ADVANCED_CONTENT_RATINGS = [
  { value: 1, label: '全年龄' },
  { value: 2, label: 'R-18' },
  { value: 3, label: 'R-18G' },
] as const;

/** 作者、玩家（全局）、本对话三处都用这一套；null = 没调过。都没调就不传给模型，用平台默认。 */
export const AdvancedModelParamsSchema = z
  .object({
    temperature: z.number().min(0).max(2).nullable(),
    top_p: z.number().min(0).max(1).nullable(),
    frequency_penalty: z.number().min(-2).max(2).nullable(),
    presence_penalty: z.number().min(-2).max(2).nullable(),
  })
  .strict();
export type AdvancedModelParams = z.infer<typeof AdvancedModelParamsSchema>;
export const emptyAdvancedModelParams = (): AdvancedModelParams => ({
  temperature: null,
  top_p: null,
  frequency_penalty: null,
  presence_penalty: null,
});

/** 空、`asset:<图片编号>`（已转存到我们这里）或原来的外链（还没转存）。绝不存带时效的签名地址。 */
const ImageRef = z.string().max(4_000);
export const ADVANCED_IMAGE_ASSET_PREFIX = 'asset:';
export function advancedImageAssetId(ref: string): string | null {
  return ref.startsWith(ADVANCED_IMAGE_ASSET_PREFIX)
    ? ref.slice(ADVANCED_IMAGE_ASSET_PREFIX.length)
    : null;
}

export const AdvancedCardContentSchema = z
  .object({
    schema_version: z.literal(1),
    info: z
      .object({
        title: ShortText,
        summary: LongText,
        tags: z.array(ShortText).max(ADVANCED_CARD_LIMITS.tags),
        language: z.string().max(40),
        /** 受众定位（春水 targetAudience 原值）；界面不显示，只照原样保存 */
        target_audience: z.number().int().nullable(),
        /** 内容分级（春水 contentRating 原值），取值见 ADVANCED_CONTENT_RATINGS；没选为 null */
        content_rating: z.number().int().min(1).max(3).nullable(),
        content_warnings: z.array(ShortText).max(50),
        /** 作者写给自己看的：不发给模型，玩家看不到，导出也不带 */
        author_notes: LongText.optional(),
      })
      .strict(),
    prompt: z
      .object({
        jailbreak_enabled: z.boolean(),
        jailbreak_prompt: LongText,
        system_prompt: LongText,
        output_format: LongText,
        pre_prompt: LongText,
        post_prompt: LongText,
        world_book: z.array(AdvancedWorldBookEntrySchema).max(ADVANCED_CARD_LIMITS.worldBook),
        world_book_groups: z
          .array(AdvancedWorldBookGroupSchema)
          .max(ADVANCED_CARD_LIMITS.worldBookGroups),
        /** 只改显示的规则也在这里，显示时一并读取，不存两份 */
        text_rules: z.array(AdvancedTextRuleSchema).max(ADVANCED_CARD_LIMITS.textRules),
        model_params: AdvancedModelParamsSchema,
      })
      .strict(),
    display: z
      .object({
        guide_html: LongText,
        custom_css: LongText,
        css_compat_mode: z.string().max(40),
        /** 按哪家平台的习惯显示回复；没写 = 春水。风月留着 `<font color>`，样式多半只按浅色底设计 */
        origin: z.literal('fengyue').optional(),
        cover: ImageRef,
        background_desktop: ImageRef,
        background_mobile: ImageRef,
        openings: z.array(AdvancedOpeningSchema).max(ADVANCED_CARD_LIMITS.openings),
        /** 作者推荐的模型编号（我们自己的目录）；空串 = 没推荐。聊天页只提示，不替玩家切换 */
        recommended_model: z.string().max(200),
        /** 春水编辑页有这一栏，但对话里不显示（实测）；只照原样保存和导出，界面不出现 */
        suggested_questions: z
          .array(z.string().max(5_000))
          .max(ADVANCED_CARD_LIMITS.suggestedQuestions),
        shortcut_commands: z
          .array(AdvancedShortcutSchema)
          .max(ADVANCED_CARD_LIMITS.shortcutCommands),
      })
      .strict(),
  })
  .strict();
export type AdvancedCardContent = z.infer<typeof AdvancedCardContentSchema>;

export function emptyAdvancedCardContent(): AdvancedCardContent {
  return {
    schema_version: 1,
    info: {
      title: '',
      summary: '',
      tags: [],
      language: 'zh-CN',
      target_audience: null,
      content_rating: null,
      content_warnings: [],
    },
    prompt: {
      jailbreak_enabled: true,
      jailbreak_prompt: '',
      system_prompt: '',
      output_format: '',
      pre_prompt: '',
      post_prompt: '',
      world_book: [],
      world_book_groups: [],
      text_rules: [],
      model_params: emptyAdvancedModelParams(),
    },
    display: {
      guide_html: '',
      custom_css: '',
      css_compat_mode: '',
      cover: '',
      background_desktop: '',
      background_mobile: '',
      openings: [],
      recommended_model: '',
      suggested_questions: [],
      shortcut_commands: [],
    },
  };
}

/** 原文件里有、但这一版没有带进来生效的内容；只给条数，原文件整份留底。 */
export const ADVANCED_IMPORT_NOTE_KINDS = [
  'images',
  'cg',
  'bgm',
  'shortcuts',
  'suggested_questions',
  'alternate_greetings',
  'depth_prompt',
  'scripts',
  'world_book',
  'text_rules',
  'unknown_fields',
] as const;
export const AdvancedImportNoteSchema = z
  .object({ kind: z.enum(ADVANCED_IMPORT_NOTE_KINDS), count: z.number().int().positive() })
  .strict();
export type AdvancedImportNote = z.infer<typeof AdvancedImportNoteSchema>;

export interface AdvancedCard {
  id: string;
  revision: number;
  state: 'draft' | 'ready';
  visibility: CreatorVisibility;
  import_source: AdvancedImportSource;
  content: AdvancedCardContent;
  /** content 里每个 asset:<编号> 对应的可访问地址，约 30～60 分钟后失效，不要存 */
  image_urls: Record<string, string>;
  created_at: string;
  updated_at: string;
}
export interface GetAdvancedCardData {
  card: AdvancedCard;
}
export interface ImportAdvancedCardData {
  card: AdvancedCard;
  notes: AdvancedImportNote[];
}

/** POST /api/advanced-cards/import：id 由前端生成，断网重试同一个 id 得到同一张卡。 */
export const ImportAdvancedCardSchema = z
  .object({ id: z.string().uuid(), raw: z.record(z.unknown()) })
  .strict();
export type ImportAdvancedCardRequest = z.infer<typeof ImportAdvancedCardSchema>;
/** POST /api/advanced-cards：新建空白卡。 */
export const CreateAdvancedCardSchema = z.object({ id: z.string().uuid() }).strict();
export type CreateAdvancedCardRequest = z.infer<typeof CreateAdvancedCardSchema>;
/** PATCH /api/advanced-cards/:id */
export const SaveAdvancedCardSchema = z
  .object({
    expected_revision: z.number().int().positive(),
    content: AdvancedCardContentSchema,
  })
  .strict();
export type SaveAdvancedCardRequest = z.infer<typeof SaveAdvancedCardSchema>;
/** POST /api/advanced-cards/:id/image-transfers：转存一张外链图片；同一作者同一链接重复调用得到同一张。 */
export const TransferAdvancedImageSchema = z
  .object({ url: z.string().trim().min(1).max(4_000) })
  .strict();
export type TransferAdvancedImageRequest = z.infer<typeof TransferAdvancedImageSchema>;
export interface TransferAdvancedImageData {
  asset_id: string;
  image_url: string;
}
/** POST /api/advanced-cards/:id/publish：公开与私密都直接通过，没有审核。 */
export const PublishAdvancedCardSchema = z
  .object({
    expected_revision: z.number().int().positive(),
    visibility: CreatorVisibilitySchema,
  })
  .strict();
export type PublishAdvancedCardRequest = z.infer<typeof PublishAdvancedCardSchema>;

/** PUT /api/advanced-cards/:id/visibility：已发布的卡在公开与私密之间切换，不改内容。 */
export const SetAdvancedVisibilitySchema = PublishAdvancedCardSchema;
export type SetAdvancedVisibilityRequest = z.infer<typeof SetAdvancedVisibilitySchema>;

/** 导入失败的业务原因，前端据此给不同提示。 */
export const ADVANCED_IMPORT_UNRECOGNIZED = 'ADVANCED_IMPORT_UNRECOGNIZED';
export const ADVANCED_IMPORT_TOO_LARGE = 'ADVANCED_IMPORT_TOO_LARGE';
export const ADVANCED_IMAGE_UNAVAILABLE = 'ADVANCED_IMAGE_UNAVAILABLE';

/** 发布必填：大厅展示和开聊都要用到的最少几项。 */
export function advancedPublishMissingFields(content: AdvancedCardContent): string[] {
  return [
    ...(content.info.title.trim() ? [] : ['作品名称']),
    ...(content.info.summary.trim() ? [] : ['简介']),
    ...(content.prompt.system_prompt.trim() ? [] : ['人设与规则']),
    ...(advancedImageAssetId(content.display.cover) ? [] : ['封面图']),
  ];
}
