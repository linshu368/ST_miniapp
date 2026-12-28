/** 高级卡对话页：显示内容与对话设置。发消息、重新生成、停止、删除沿用 conversations 的接口。 */
import { z } from 'zod';
import {
  AdvancedModelParamsSchema,
  type AdvancedModelParams,
  type AdvancedOpening,
  type AdvancedShortcut,
  type AdvancedTextRule,
} from './advanced-cards';

const ChatPrompt = z.string().max(20_000);
/** 玩家给这段对话做的设置；history_rounds 与四项模型参数的 null = 没调过，用全局或卡里的。 */
export const AdvancedChatSettingsSchema = AdvancedModelParamsSchema.extend({
  history_rounds: z.number().int().min(0).max(50).nullable(),
  /** 接在卡的输出格式后面 */
  system_prompt: ChatPrompt,
  /** 接在卡的前置词、后置词后面 */
  pre_prompt: ChatPrompt,
  post_prompt: ChatPrompt,
}).strict();
export type AdvancedChatSettings = z.infer<typeof AdvancedChatSettingsSchema>;

/** GET /api/v1/conversations/:id/advanced-view；已有对话固定在当时的版本，还没开始的取最新可用内容。 */
export interface AdvancedChatView {
  title: string;
  /** 引导页（完整网页）；对话已经开始就不再下发 */
  guide_html: string;
  openings: AdvancedOpening[];
  suggested_questions: string[];
  shortcut_commands: AdvancedShortcut[];
  custom_css: string;
  /** 约 30～60 分钟后失效，不要存 */
  background_url: string | null;
  /** 启用的规则，去掉只改发给模型的；改写存储和映射隐藏也会影响显示 */
  display_rules: AdvancedTextRule[];
  /** 当前生效的基础记忆轮数 */
  history_rounds: number;
  settings: AdvancedChatSettings;
  /** 玩家对所有高级卡对话生效的模型参数 */
  player_params: AdvancedModelParams;
  /** 作者在卡里设的模型参数 */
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

/** PATCH /api/v1/advanced-chat-preferences：全局模型参数，规则同上。 */
export const PatchAdvancedChatPreferencesSchema = AdvancedModelParamsSchema.partial().strict();
export type PatchAdvancedChatPreferencesRequest = z.infer<
  typeof PatchAdvancedChatPreferencesSchema
>;
export interface PatchAdvancedChatPreferencesData {
  player_params: AdvancedModelParams;
}
