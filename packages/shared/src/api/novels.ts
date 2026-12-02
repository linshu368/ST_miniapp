/**
 * 小说阅读契约（第一期）。
 *
 * 数据来自离线导入（app_core.novels / novel_chapters）。对外只给展示字段：
 * 不透传原始书名（常混标签、作者）、来源 job_id、分章指纹。
 * 喜欢 = 收藏，只有一个按钮；like_count = 来源星标 + 本站喜欢数，前端用 formatNovelLikeCount 显示（>999 显示 999+）。
 */
import { z } from 'zod';

/** 标签库（用户给定，模型只能从中选；导入时库外标签丢弃）。「全部标签」面板按这五组展开。 */
export const NOVEL_TAG_GROUPS: ReadonlyArray<{ name: string; tags: readonly string[] }> = [
  {
    name: '性格与人设',
    tags: [
      '傲娇',
      '病娇',
      '三无',
      '小恶魔',
      '元气',
      '毒舌',
      '圣母',
      '圣女',
      '弱气',
      '女王',
      '辣妹',
      '笨蛋美人',
      '高冷',
      '腹黑',
      '温柔',
      '内向',
      '外向',
      '天然呆',
      '病弱',
      '疯狂',
      '冷酷',
    ],
  },
  {
    name: '身份与关系',
    tags: [
      '妈妈',
      '人妻',
      '女仆',
      '女上司',
      '女总裁',
      '老师',
      '师尊',
      '护士',
      '医生',
      '修女',
      '偶像',
      '魅魔',
      '青梅竹马',
      '前任',
      '前女友',
      '继母',
      '继女',
      '姐姐',
      '妹妹',
      '女儿',
      '同桌',
      '学姐',
      '学妹',
      '寡妇',
      '未亡人',
      '公主',
      '伪娘',
    ],
  },
  {
    name: '题材与世界观',
    tags: [
      '古风',
      '修仙',
      '校园',
      '赛博朋克',
      '末世',
      '废土',
      '西幻',
      'ABO',
      '克苏鲁',
      '无限流',
      '职场',
      '办公室',
      '穿越',
      '异世界',
      '现代',
      '民国',
      '魔法少女',
      '都市传说',
      '监狱',
    ],
  },
  {
    name: '外貌与特征',
    tags: [
      '黑丝',
      '白丝',
      '兽耳',
      '兽娘',
      '精灵',
      '天使',
      '恶魔',
      '吸血鬼',
      '机器人',
      '仿生人',
      '人偶',
      '幽灵',
      '僵尸',
      '扶他',
      '巨乳',
      '贫乳',
      '御姐',
      '熟女',
    ],
  },
  {
    name: '玩法与XP',
    tags: [
      '纯爱',
      '催眠',
      '恶堕',
      '怀孕',
      '授种',
      '露出',
      '睡眠',
      '夜袭',
      '强制',
      '脏话',
      '粗口',
      'M向(受)',
      'S向(攻/抖S)',
      '调教',
      '逆推',
      'NTR',
      '乱伦',
      '精神控制',
      '常识修改',
      '禁锢',
      '监禁',
      '多人',
      '3P',
      '百合',
    ],
  },
];
export const NOVEL_TAGS: ReadonlySet<string> = new Set(
  NOVEL_TAG_GROUPS.flatMap((group) => group.tags)
);

export const NOVEL_FEED_PAGE_SIZE = 30;
export const NOVEL_LIKED_PAGE_SIZE = 30;

/** 喜欢数显示：最多 999，超过显示 999+ */
export function formatNovelLikeCount(count: number): string {
  if (!Number.isFinite(count) || count <= 0) return '0';
  return count > 999 ? '999+' : String(Math.floor(count));
}

export interface NovelSummary {
  id: string;
  title: string;
  /** 正文前 100 字 */
  summary: string;
  tags: string[];
  like_count: number;
  liked: boolean;
}

export interface NovelProgress {
  /** 从 1 开始 */
  chapter_no: number;
  /** 章内位置 0–1 */
  position: number;
}

export interface NovelContinueReading {
  novel: NovelSummary;
  chapter_count: number;
  progress: NovelProgress;
}

/** GET /api/novels/feed 的响应体。continue_reading / top_tags 只在首页（无 cursor、无筛选）给。 */
export interface GetNovelFeedData {
  /** 标签横条：按上架小说数从多到少的前几个标签 */
  top_tags: string[] | null;
  continue_reading: NovelContinueReading | null;
  items: NovelSummary[];
  next_cursor: string | null;
}

const OffsetCursorSchema = z.string().regex(/^\d{1,6}$/);

/**
 * 书库专区：free「免费畅读」只放非会员也能读全本的书（不含收藏量到付费门槛的书）；
 * popular「人气精选」是全部上架小说，按收藏加权，收藏多的付费书靠前。
 * 不传按 popular 处理（旧客户端）；有搜索词时忽略专区，搜全库。
 */
export const NOVEL_FEED_ZONES = ['free', 'popular'] as const;
export type NovelFeedZone = (typeof NOVEL_FEED_ZONES)[number];

export const NovelFeedQuerySchema = z
  .object({
    cursor: OffsetCursorSchema.optional(),
    zone: z.enum(NOVEL_FEED_ZONES).optional(),
    tag: z.string().trim().min(1).max(20).optional(),
    q: z.string().trim().min(1).max(40).optional(),
  })
  .strict();
export type NovelFeedQuery = z.infer<typeof NovelFeedQuerySchema>;

/**
 * 付费书的阅读权限：trial = 只能试读开头；vip = 会员期内全本；unlocked = 用星尘永久解锁过。
 * 免费书（收藏量不到门槛或付费墙关闭）没有这个对象。
 */
export type NovelAccess = 'trial' | 'vip' | 'unlocked';

export interface NovelPaywall {
  access: NovelAccess;
  trial_chars: number;
  /** 星尘单本解锁价；解锁时原样带回，服务端价格变了会拒绝 */
  unlock_credits: number;
  /** 曾经是会员、现已过期：弹窗用「续费」 */
  vip_expired: boolean;
}

export interface NovelDetail extends NovelSummary {
  chapter_count: number;
  progress: NovelProgress | null;
  paywall: NovelPaywall | null;
}

export interface GetNovelDetailData {
  novel: NovelDetail;
}

export interface NovelChapter {
  novel_id: string;
  chapter_no: number;
  chapter_count: number;
  /** 「第 N 章」 */
  title: string;
  paragraphs: string[];
  /** 非 null = 只给了试读部分（付费书、未解锁，只会出现在第 1 章） */
  trial: NovelChapterTrial | null;
}

export interface NovelChapterTrial {
  /** 试读给出的字数 */
  chars: number;
  /** 本章全文字数：试读位置 × chars / chapter_chars = 全章位置 */
  chapter_chars: number;
  /** 全书剩余字数（约数，用于「后面还有 X 万字」） */
  remaining_chars: number;
}

/** 非会员请求付费书第 2 章起：403 */
export const NOVEL_LOCKED_ERROR_CODE = 'NOVEL_LOCKED';
/** 解锁时带的价格与服务端不一致：409，消息里有新价格 */
export const NOVEL_PRICE_CHANGED_ERROR_CODE = 'PRICE_CHANGED';

/** POST /api/novels/:id/unlock：credits = 用户看到并确认的价格 */
export const UnlockNovelSchema = z
  .object({ credits: z.number().int().min(1).max(100_000) })
  .strict();
export type UnlockNovel = z.infer<typeof UnlockNovelSchema>;

export interface UnlockNovelData {
  /** charged = 这次扣了；already_unlocked = 之前买过；vip = 会员不用买；free = 免费书 */
  outcome: 'charged' | 'already_unlocked' | 'vip' | 'free';
  charged_credits: number;
}

export interface GetNovelChapterData {
  chapter: NovelChapter;
}

export const SetNovelLikeSchema = z.object({ liked: z.boolean() }).strict();
export type SetNovelLike = z.infer<typeof SetNovelLikeSchema>;

export interface SetNovelLikeData {
  liked: boolean;
  like_count: number;
}

export const SetNovelProgressSchema = z
  .object({
    chapter_no: z.number().int().min(1).max(100_000),
    position: z.number().min(0).max(1),
  })
  .strict();
export type SetNovelProgress = z.infer<typeof SetNovelProgressSchema>;

export const LikedNovelsQuerySchema = z.object({ cursor: OffsetCursorSchema.optional() }).strict();

export interface LikedNovel extends NovelSummary {
  progress: NovelProgress | null;
}

/** GET /api/novels/liked：创作 › 收藏 › 小说，按喜欢时间倒序 */
export interface GetLikedNovelsData {
  items: LikedNovel[];
  next_cursor: string | null;
}

/**
 * 运营托管配置 novel_feed_config。
 * - 全部小说：每人每天一次质量加权随机顺序，权重 = (来源星标 + 本站喜欢 × platform_like_weight + base_weight) ^ alpha；
 *   读过 / 已喜欢的权重乘 seen_factor。
 * - hot_min_stars / hot_size / hot_rotation_days：原热门榜参数，热门榜 12-02 已下线、后端不再读取；
 *   数据库校验仍要求这 7 个键，等迁移改校验时一起删。
 * 没配或配坏时后端用 DEFAULT_NOVEL_FEED_CONFIG 并记 warn。
 */
export const NOVEL_FEED_CONFIG_KEY = 'novel_feed_config';

export const NovelFeedConfigSchema = z
  .object({
    alpha: z.number().min(0).max(10),
    platform_like_weight: z.number().min(0).max(1_000),
    base_weight: z.number().min(1).max(100_000),
    seen_factor: z.number().min(0).max(1),
    hot_min_stars: z.number().int().min(0).max(100_000),
    hot_size: z.number().int().min(1).max(100),
    hot_rotation_days: z.number().int().min(1).max(30),
  })
  .strict();
export type NovelFeedConfig = z.infer<typeof NovelFeedConfigSchema>;

/**
 * 运营托管配置 novel_paywall_config：收藏量（来源星标 + 本站喜欢）≥ min_likes 的书，非会员只能试读开头
 * trial_chars 字，之后开 VIP 或用 unlock_credits 星尘单本永久解锁（先扣专项再扣通用）。enabled=false 即全部免费。
 * 随目录快照读取（最多 10 分钟生效）；没配或配坏用 DEFAULT_NOVEL_PAYWALL_CONFIG 并记 warn。
 */
export const NOVEL_PAYWALL_CONFIG_KEY = 'novel_paywall_config';

export const NovelPaywallConfigSchema = z
  .object({
    enabled: z.boolean(),
    min_likes: z.number().int().min(1).max(1_000_000),
    trial_chars: z.number().int().min(100).max(10_000),
    unlock_credits: z.number().int().min(1).max(100_000),
  })
  .strict();
export type NovelPaywallConfig = z.infer<typeof NovelPaywallConfigSchema>;

export const DEFAULT_NOVEL_PAYWALL_CONFIG: NovelPaywallConfig = {
  enabled: true,
  min_likes: 999,
  trial_chars: 1500,
  unlock_credits: 180,
};

export const DEFAULT_NOVEL_FEED_CONFIG: NovelFeedConfig = {
  alpha: 3,
  platform_like_weight: 30,
  base_weight: 50,
  seen_factor: 0.3,
  hot_min_stars: 999,
  hot_size: 20,
  hot_rotation_days: 3,
};
