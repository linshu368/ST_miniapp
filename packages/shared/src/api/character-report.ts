import { z } from 'zod';

export const CHARACTER_REPORT_REASONS = ['plagiarism', 'violation', 'spam', 'other'] as const;

export type CharacterReportReason = (typeof CHARACTER_REPORT_REASONS)[number];

export const CHARACTER_REPORT_REASON_LABELS: Record<CharacterReportReason, string> = {
  plagiarism: '抄袭 / 搬运',
  violation: '违规 / 不当内容',
  spam: '广告 / 诈骗导流',
  other: '其他问题',
};

export const MIN_CHARACTER_REPORT_DETAIL_CHARS = 5;
export const MAX_CHARACTER_REPORT_DETAIL_CHARS = 1000;
export const MAX_CHARACTER_REPORT_IMAGES = 3;

const BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/;

export const CharacterReportImageSchema = z
  .object({
    data_base64: z
      .string()
      .min(16)
      .refine((value) => BASE64_RE.test(value), '图片编码无效'),
  })
  .strict();

export const SubmitCharacterReportSchema = z
  .object({
    /** 客户端单次提交幂等 UUID；超时重试保持同一 ID，防止重复建单 */
    report_id: z.string().uuid(),
    reason: z.enum(CHARACTER_REPORT_REASONS),
    detail: z
      .string()
      .trim()
      .min(MIN_CHARACTER_REPORT_DETAIL_CHARS, '请至少填写 5 个字的原因说明')
      .max(MAX_CHARACTER_REPORT_DETAIL_CHARS, '原因说明最多 1000 字')
      .refine(
        (value) => !/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(value),
        '原因说明包含不支持的字符'
      ),
    images: z
      .array(CharacterReportImageSchema)
      .max(MAX_CHARACTER_REPORT_IMAGES, '最多上传 3 张证据截图')
      .default([]),
  })
  .strict();

export type SubmitCharacterReportRequest = z.infer<typeof SubmitCharacterReportSchema>;

export interface SubmitCharacterReportData {
  reported: true;
}
