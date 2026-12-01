import { NOVEL_TAGS } from '@miniapp/shared';
import { z } from 'zod';

/**
 * 小说原始导入格式：JSON Lines（UTF-8，一行一部小说），由上游脚本生成。
 * 导入流程只认这个格式：整份校验 → 分章（每章 ≤ 1 万字）→ 简介取正文前 100 字 → 写库。
 *
 * {"source_key":"…","title":"…","tags":["…"],"stars":999,"text":"全文…","source_title":"…"}
 */

/** 涉及未成年人性内容的标记：带这些标签的整部不导入 */
export const BLOCKED_TAGS: ReadonlySet<string> = new Set(['涉未成年', '萝莉']);

const chars = (text: string) => Array.from(text).length;

export const RawNovelSchema = z
  .object({
    /** 来源编号：唯一且稳定（用目录里的 job_id），同编号再导入即覆盖更新 */
    source_key: z.string().min(1).max(128),
    /** 展示书名，去掉首尾空白后 1–60 字 */
    title: z
      .string()
      .refine((t) => chars(t.trim()) >= 1 && chars(t.trim()) <= 60, '书名需 1–60 字'),
    /** 标签：只能取标签库里的词，不重复，最多 12 个；可为空数组 */
    tags: z
      .array(z.string())
      .max(12)
      .refine(
        (tags) => tags.every((t) => NOVEL_TAGS.has(t) || BLOCKED_TAGS.has(t)),
        '有标签不在标签库'
      )
      .refine((tags) => new Set(tags).size === tags.length, '标签重复'),
    /** 原站收藏星标数，非负整数（推荐排序用） */
    stars: z.number().int().min(0),
    /** 全文：导入时自动分章，不用自己切 */
    text: z.string().refine((t) => t.trim().length > 0, '正文为空'),
    /** 可选：原始书名，只做留档；不给就用 title */
    source_title: z.string().max(500).optional(),
  })
  .strict();

export type RawNovel = z.infer<typeof RawNovelSchema>;

export interface RawFileError {
  /** 文件里的行号（从 1 起） */
  line: number;
  /** 字段与原因，不含正文 */
  reason: string;
}

/** 逐行校验整份文件；有任何错误时调用方整体中止，不导入部分内容 */
export function readRawFile(text: string): { novels: RawNovel[]; errors: RawFileError[] } {
  const novels: RawNovel[] = [];
  const errors: RawFileError[] = [];
  const seen = new Set<string>();
  text.split('\n').forEach((line, index) => {
    if (!line.trim()) return;
    let value: unknown;
    try {
      value = JSON.parse(line);
    } catch {
      errors.push({ line: index + 1, reason: '不是合法 JSON' });
      return;
    }
    const parsed = RawNovelSchema.safeParse(value);
    if (!parsed.success) {
      const reason = parsed.error.issues
        .map((issue) => `${issue.path.join('.') || '(整行)'}: ${issue.message}`)
        .join('; ');
      errors.push({ line: index + 1, reason });
      return;
    }
    if (seen.has(parsed.data.source_key)) {
      errors.push({ line: index + 1, reason: 'source_key: 与前面的行重复' });
      return;
    }
    seen.add(parsed.data.source_key);
    novels.push(parsed.data);
  });
  return { novels, errors };
}

/** 排除清单：一行一个 source_key，空行与 # 注释行忽略 */
export function parseJobList(text: string): Set<string> {
  return new Set(
    text
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith('#'))
  );
}
