/** 高级卡对话页：显示内容与对话设置。发消息、重新生成、停止、删除沿用 conversations 的接口。 */
import { z } from 'zod';
import {
  AdvancedModelParamsSchema,
  AdvancedWorldBookEntrySchema,
  type AdvancedModelParams,
  type AdvancedOpening,
  type AdvancedShortcut,
  type AdvancedTextRule,
  type AdvancedWorldBookEntry,
} from './advanced-cards';

const ChatPrompt = z.string().max(20_000);
/** 玩家给这段对话做的设置；四项模型参数的 null = 没调过，用全局或卡里的。 */
export const AdvancedChatSettingsSchema = AdvancedModelParamsSchema.extend({
  /** 接在卡的输出格式后面 */
  system_prompt: ChatPrompt,
  /** 接在卡的前置词、后置词后面 */
  pre_prompt: ChatPrompt,
  post_prompt: ChatPrompt,
}).strict();
export type AdvancedChatSettings = z.infer<typeof AdvancedChatSettingsSchema>;

/** 玩家给一段对话加的世界书：手写的，远用不到卡的规模；数据库另有总字数上限。 */
export const ADVANCED_CHAT_WORLD_BOOK_LIMITS = { entries: 100, totalChars: 200_000 } as const;
export const AdvancedChatWorldBookSchema = z
  .array(AdvancedWorldBookEntrySchema)
  .max(ADVANCED_CHAT_WORLD_BOOK_LIMITS.entries)
  .refine(
    (entries) => JSON.stringify(entries).length <= ADVANCED_CHAT_WORLD_BOOK_LIMITS.totalChars,
    '世界书内容太长'
  );

/** GET /api/v1/conversations/:id/advanced-view；已有对话固定在当时的版本，还没开始的取最新可用内容。 */
export interface AdvancedChatView {
  title: string;
  /** 引导页（完整网页）；对话已经开始就不再下发 */
  guide_html: string;
  openings: AdvancedOpening[];
  shortcut_commands: AdvancedShortcut[];
  custom_css: string;
  /** 选用的 MOD 的样式，叠在 custom_css 后面；没有是空串 */
  mod_css: string;
  /** 这段对话里启用了几个 MOD */
  mod_count: number;
  /** 按哪家平台的习惯显示回复，见 AdvancedCardContent；null = 春水 */
  origin: 'fengyue' | null;
  /** 已经把 MOD 的背景算进来；约 30～60 分钟后失效，不要存 */
  background_url: string | null;
  /** 卡和 MOD 启用的规则，去掉只改发给模型的；改写存储和映射隐藏也会影响显示 */
  display_rules: AdvancedTextRule[];
  /** 作者推荐的模型；没推荐是空串。只提示，不替玩家切换 */
  recommended_model: string;
  settings: AdvancedChatSettings;
  /** 只属于这段对话的世界书，和卡里的一起生效；开分支时带过去 */
  world_book: AdvancedWorldBookEntry[];
  /** 玩家对所有高级卡对话生效的模型参数 */
  player_params: AdvancedModelParams;
  /** 玩家没调时用的模型参数：选用的 MOD 的优先，其余是卡作者设的 */
  card_params: AdvancedModelParams;
}
export interface GetAdvancedChatViewData {
  view: AdvancedChatView;
}

/** PATCH /api/v1/conversations/:id/advanced-settings：没带的项不动，null 恢复默认；返回保存后的全部设置。 */
export const PatchAdvancedChatSettingsSchema = AdvancedChatSettingsSchema.partial().strict();
export type PatchAdvancedChatSettingsRequest = z.infer<typeof PatchAdvancedChatSettingsSchema>;
export interface PatchAdvancedChatSettingsData {
  settings: AdvancedChatSettings;
}

/** PUT /api/v1/conversations/:id/advanced-world-book：整份替换，空数组就是清空。 */
export const PutAdvancedChatWorldBookSchema = z
  .object({ entries: AdvancedChatWorldBookSchema })
  .strict();
export type PutAdvancedChatWorldBookRequest = z.infer<typeof PutAdvancedChatWorldBookSchema>;
export interface PutAdvancedChatWorldBookData {
  world_book: AdvancedWorldBookEntry[];
}

/** PATCH /api/v1/advanced-chat-preferences：全局模型参数，规则同上。 */
export const PatchAdvancedChatPreferencesSchema = AdvancedModelParamsSchema.partial().strict();
export type PatchAdvancedChatPreferencesRequest = z.infer<
  typeof PatchAdvancedChatPreferencesSchema
>;
export interface PatchAdvancedChatPreferencesData {
  player_params: AdvancedModelParams;
}
