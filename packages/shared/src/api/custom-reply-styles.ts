// 用户自己加的回复风格：POST/PATCH/DELETE /api/v1/custom-reply-styles，
// 以及 generation-config 里随偏好一起下发的列表。
//
// 和预设风格的区别：预设风格的 description 只给用户看，喂给模型的是运营配置里另写的规则；
// 自己加的标签，instructions 原文就是喂给模型的（拼进主体模板「用户手写要求」），name 只用于显示、不喂。

import { z } from 'zod';

export const MAX_CUSTOM_REPLY_STYLES = 5;
export const CUSTOM_REPLY_STYLE_NAME_MAX = 5;
export const CUSTOM_REPLY_STYLE_INSTRUCTIONS_MAX = 300;

/** 与数据库 CHECK 同口径：去首尾空白后计字数（按 Unicode 码点）。 */
function charLength(value: string): number {
  return Array.from(value).length;
}

const NameSchema = z
  .string()
  .trim()
  .refine((value) => charLength(value) <= CUSTOM_REPLY_STYLE_NAME_MAX, '标签名最多 5 个字');

const InstructionsSchema = z
  .string()
  .trim()
  .min(1, '请写具体要求')
  .refine(
    (value) => charLength(value) <= CUSTOM_REPLY_STYLE_INSTRUCTIONS_MAX,
    '具体要求最多 300 字'
  );

export const CustomReplyStyleSchema = z
  .object({
    id: z.string().uuid(),
    name: z.string().min(1),
    instructions: z.string().min(1),
    enabled: z.boolean(),
  })
  .strict();
export type CustomReplyStyle = z.infer<typeof CustomReplyStyleSchema>;

/**
 * 标签名不填时取具体要求的开头：折叠空白，到第一个断句标点为止，最多 5 个字，去掉末尾的标点和空白
 * （「慢一点，第 4 条」→「慢一点」，不截成「慢一点，第」）。服务端以它为准落库。
 */
export function deriveCustomReplyStyleName(instructions: string): string {
  const compact = instructions.replace(/\s+/g, ' ').trim();
  const clause = compact.split(/[，。！？；：、,.!?;:\n]/u).find((part) => part.trim() !== '');
  const head = Array.from((clause ?? compact).trim())
    .slice(0, CUSTOM_REPLY_STYLE_NAME_MAX)
    .join('');
  return head.replace(/[\s\p{P}\p{S}]+$/u, '') || head.trim();
}

// ==== POST /api/v1/custom-reply-styles ====

export interface CreateCustomReplyStyleRequest {
  instructions: string;
  /** 不填（空串或 null）时由服务端取具体要求的开头 */
  name?: string | null;
}

export const CreateCustomReplyStyleRequestSchema: z.ZodType<CreateCustomReplyStyleRequest> = z
  .object({
    instructions: InstructionsSchema,
    name: NameSchema.nullable().optional(),
  })
  .strict();

// ==== PATCH /api/v1/custom-reply-styles/:id ====

export interface UpdateCustomReplyStyleRequest {
  instructions?: string;
  /** 空串或 null = 改回取具体要求的开头 */
  name?: string | null;
  enabled?: boolean;
}

export const UpdateCustomReplyStyleRequestSchema: z.ZodType<UpdateCustomReplyStyleRequest> = z
  .object({
    instructions: InstructionsSchema.optional(),
    name: NameSchema.nullable().optional(),
    enabled: z.boolean().optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, '至少要改一项');

/** 新建、修改只回这一条：前端按 id 合并，避免并发切换时旧的整表覆盖新状态。 */
export interface CustomReplyStyleData {
  style: CustomReplyStyle;
}

// ==== DELETE /api/v1/custom-reply-styles/:id ====

export interface DeleteCustomReplyStyleData {
  id: string;
}
