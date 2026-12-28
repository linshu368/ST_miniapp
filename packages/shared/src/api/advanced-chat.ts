/** 高级卡对话页：显示内容与对话设置。发消息、重新生成、停止、删除沿用 conversations 的接口。 */
import { z } from 'zod';
import type { AdvancedOpening, AdvancedShortcut, AdvancedTextRule } from './advanced-cards';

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
}
export interface GetAdvancedChatViewData {
  view: AdvancedChatView;
}

/** PATCH /api/v1/conversations/:id/advanced-settings；null = 恢复成卡里的默认值。 */
export const PatchAdvancedChatSettingsSchema = z
  .object({ history_rounds: z.number().int().min(0).max(50).nullable() })
  .strict();
export type PatchAdvancedChatSettingsRequest = z.infer<typeof PatchAdvancedChatSettingsSchema>;
export interface PatchAdvancedChatSettingsData {
  history_rounds: number | null;
}
