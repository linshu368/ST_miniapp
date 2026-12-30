import { z } from 'zod';
import { AdvancedImportNoteSchema, AdvancedImportSourceSchema } from './advanced-cards';

/** 运营 CLI `world-card import`：把买来的卡一张张导进来，由官方发布、不写作者，记下是哪一批。 */

/** 后端收到的图片不是一张新图：别的卡已经用它当封面，换一张再试 */
export const ADVANCED_COVER_USED = 'ADVANCED_COVER_USED';
/** 买卡那天的日期；同一天有第二批在后面加 -2 */
export const PURCHASE_BATCH_PATTERN = /^\d{4}-\d{2}-\d{2}(-\d{1,2})?$/;

export const AdminImportAdvancedCardRequestSchema = z
  .object({
    batch: z.string().regex(PURCHASE_BATCH_PATTERN),
    /** 导出文件的 JSON 原文 */
    raw: z.record(z.unknown()),
    /** 原文件没有能用的封面时用它；不给就必须用原文件自带的，取不到算失败，重跑会再取 */
    cover_base64: z.string().min(1).optional(),
    publish: z.boolean(),
  })
  .strict();
export type AdminImportAdvancedCardRequest = z.infer<typeof AdminImportAdvancedCardRequestSchema>;

export const AdminImportAdvancedCardDataSchema = z.object({
  id: z.string().uuid(),
  source: AdvancedImportSourceSchema,
  /** false = 以前导过同一份文件，沿用原来那张和它的批次 */
  created: z.boolean(),
  public: z.boolean(),
  /** 给的图有没有用上 */
  cover_used: z.boolean(),
  /** 公开前还缺的必填项 */
  missing: z.array(z.string()),
  notes: z.array(AdvancedImportNoteSchema),
});
export type AdminImportAdvancedCardData = z.infer<typeof AdminImportAdvancedCardDataSchema>;
