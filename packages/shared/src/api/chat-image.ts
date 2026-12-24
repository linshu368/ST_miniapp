/**
 * 对话页生图：角色回复下面的图片按钮。
 *
 * 点一下就在后台画，不影响继续聊天；画好后出现在那条回复下面。每次画都是新的一张，
 * 列表只给「这条回复现在该显示什么」：选中的或最新画好的一张 + 是否还在画 + 上次为什么没画出来；
 * 画过的全部图等打开大图再取。
 */
import { z } from 'zod';
import type { FeatureFreeTrialQuotaView } from './feature-free-trials.js';
import type { MediaBillingMode, MediaBillingPreview } from './voice.js';

/** 「改画面」只写一句话。数据库约束同值。 */
export const CHAT_IMAGE_CUSTOM_TEXT_MAX_CHARS = 40;

/**
 * 没画出来的原因，前端按它选提示语；其余未知码一律当「没画出来」。
 * - `chat_image_refused`：画之前的判断没通过，这条不能画，重试也没用。
 * - `chat_image_insufficient_balance`：画好时余额已经不够（边画边聊花掉了），没扣费也没出图。
 */
export type ChatImageErrorCode =
  | 'chat_image_refused'
  | 'chat_image_insufficient_balance'
  | 'chat_image_gate_failed'
  | 'chat_image_not_drawn'
  | 'chat_image_stalled'
  | 'chat_image_failed';

export interface ChatReplyImage {
  id: string;
  /** 限时签名地址，只有本人能拿到；过期后重新取列表即可 */
  url: string;
  width: number;
  height: number;
  /** 这张图实际怎么收的，画完就固定，不随之后的定价变 */
  billing_mode: MediaBillingMode;
  free_trial_ordinal: number | null;
  price_label: string;
}

/** 一条回复的画图状态 */
export interface ReplyImageState {
  message_id: string;
  /** 玩家在大图页选中的那张，之后又画了新的就是新的；重画期间和重画失败后都还在 */
  image: ChatReplyImage | null;
  /** 这条回复一共画好过几张 */
  drawn_count: number;
  pending: boolean;
  /** 最近一次没画出来的原因；画好或正在画时为 null */
  error_code: string | null;
}

export interface GetSessionReplyImagesData {
  images: ReplyImageState[];
}

/** 一条回复画好过的全部图，先画的在前 */
export interface GetReplyImageVersionsData {
  images: ChatReplyImage[];
}

export const ChooseReplyImageRequestSchema = z.object({ image_id: z.string().uuid() });
export type ChooseReplyImageRequest = z.infer<typeof ChooseReplyImageRequestSchema>;
export interface ChooseReplyImageData {
  image_id: string;
}

/**
 * 入口的前期引导：聊到第几轮开始、最多跟着几条新回复。只给还没用掉免费张的人；
 * 画成过、关掉卡片或看够条数就退场，之后一直是普通小图标。
 */
export const CHAT_IMAGE_INTRO_FROM_TURN = 3;
export const CHAT_IMAGE_INTRO_MAX_REPLIES = 30;

export interface ChatImageIntro {
  /** 引导开始后写完过几条回复；0 = 还没递过卡片 */
  seen_replies: number;
}

export const RecordChatImageIntroRequestSchema = z.object({
  /** seen：又写完一条带引导的回复；dismissed：玩家关掉了卡片 */
  event: z.enum(['seen', 'dismissed']),
});
export type RecordChatImageIntroRequest = z.infer<typeof RecordChatImageIntroRequestSchema>;
export interface RecordChatImageIntroData {
  recorded: true;
}

export interface GetChatImageConfigData {
  /** 开关关着、提示词没发布或上游没配置时为 false，前端不出按钮；已经画好的图照常显示 */
  enabled: boolean;
  free_trial: FeatureFreeTrialQuotaView;
  next_billing: MediaBillingPreview;
  /** null 或旧后端没返回 = 不引导 */
  intro?: ChatImageIntro | null;
}

export const CreateReplyImageRequestSchema = z.object({
  custom_text: z.string().trim().max(CHAT_IMAGE_CUSTOM_TEXT_MAX_CHARS).optional(),
  /** 从这条回复的哪张图接着改；不传就用最新一张 */
  base_image_id: z.string().uuid().optional(),
});
export type CreateReplyImageRequest = z.infer<typeof CreateReplyImageRequestSchema>;

/** 202：已受理，前端把这条标成在画，之后靠列表轮询拿结果 */
export interface CreateReplyImageData {
  image_id: string;
  message_id: string;
}

// ── 运营平台配置 ────────────────────────────────────────────────────────────

export const CHAT_IMAGE_CONFIG_KEY = 'chat_image_config';
export const CHAT_IMAGE_GATE_PROMPT_KEY = 'chat_image_gate_prompt';
export const CHAT_IMAGE_WRITER_PROMPT_KEY = 'chat_image_writer_prompt';
/** 「改画面」专用，接在写画面词后面；没发布时照写画面词里的规则重画 */
export const CHAT_IMAGE_REDRAW_PROMPT_KEY = 'chat_image_redraw_prompt';
export const CHAT_IMAGE_PROMPT_MAX_CHARS = 12_000;

export const ChatImagePromptSchema = z
  .string()
  .trim()
  .min(1, '提示词不能为空')
  .max(CHAT_IMAGE_PROMPT_MAX_CHARS);

/** 边长要是 8 的倍数，Venice 才接受 */
const SideSchema = z.number().int().min(512).max(1280).multipleOf(8);

export const ChatImageConfigSchema = z
  .object({
    enabled: z.boolean(),
    price_credits: z.number().int().min(1).max(500),
    /** 判断与写画面词共用；走 OpenRouter，短名会自动补 deepseek/ 前缀 */
    text_model: z.string().trim().min(1).max(80),
    writer_temperature: z.number().min(0).max(1.5),
    image: z
      .object({
        model: z.string().trim().min(1).max(80),
        width: SideSchema,
        height: SideSchema,
        cfg_scale: z.number().min(1).max(20),
        steps: z.number().int().min(1).max(50),
      })
      .strict(),
    quality_tags: z.array(z.string().trim().min(1).max(60)).max(10),
    /** 画质类通用负面词 */
    negative_prompt: z.string().trim().max(600),
  })
  .strict();
export type ChatImageConfig = z.infer<typeof ChatImageConfigSchema>;

export const DEFAULT_CHAT_IMAGE_CONFIG: ChatImageConfig = {
  enabled: false,
  price_credits: 40,
  text_model: 'deepseek/deepseek-v4.1-flash-1017',
  writer_temperature: 0.7,
  image: {
    model: 'wai-Illustrious',
    width: 960,
    height: 1280,
    cfg_scale: 6,
    steps: 30,
  },
  quality_tags: ['masterpiece', 'best quality', 'amazing quality'],
  negative_prompt:
    'bad quality, worst quality, worst detail, sketch, censor, bad anatomy, bad hands, text, watermark',
};
