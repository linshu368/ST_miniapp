import { z } from 'zod';
import { ADVANCED_CARD_LIMITS } from './advanced-cards';

/** 大世界卡「说一句就改」：引导页网页或对话页美化，每次只改其中一份。 */
export const ADVANCED_ASSIST_LIMITS = {
  askChars: 500,
  /** 带上前几句要求，作者说「再大一点」才接得上 */
  earlierAsks: 5,
  issues: 10,
  issueChars: 200,
  /** 再长就读不完也改不准，请作者自己改 */
  currentChars: 300_000,
} as const;

/** 前端等待要比后端总时限长一点 */
export const ADVANCED_ASSIST_TIMEOUT_MS = 95_000;

const Ask = z.string().trim().min(1).max(ADVANCED_ASSIST_LIMITS.askChars);

export const AssistAdvancedCardSchema = z
  .object({
    target: z.enum(['guide', 'css']),
    ask: Ask,
    earlier: z.array(Ask).max(ADVANCED_ASSIST_LIMITS.earlierAsks),
    /** 编辑器里此刻的内容，可能还没存上 */
    current: z.string().max(ADVANCED_CARD_LIMITS.textChars),
    /** 改完以后编辑器自己查出来的问题，带回来再改一次 */
    issues: z
      .array(z.string().min(1).max(ADVANCED_ASSIST_LIMITS.issueChars))
      .max(ADVANCED_ASSIST_LIMITS.issues),
  })
  .strict();
export type AssistAdvancedCardRequest = z.infer<typeof AssistAdvancedCardSchema>;
export type AdvancedAssistTarget = AssistAdvancedCardRequest['target'];

/** 改好以后的完整内容；没改成时返回错误，不会给半份 */
export interface AssistAdvancedCardData {
  content: string;
}

export const ADVANCED_ASSIST_FAILED = 'ASSIST_FAILED';
export const ADVANCED_ASSIST_BUSY = 'ASSIST_BUSY';
export const ADVANCED_ASSIST_TOO_LONG = 'ASSIST_TOO_LONG';
