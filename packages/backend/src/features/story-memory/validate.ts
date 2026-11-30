/**
 * 压缩结果的代码校验。不合格的结果绝不写成新版本，也就不会被注入。
 */
import { guardedShrink } from './archive-sections.js';
import { countChars } from './text.js';

export type StoryMemoryRejection =
  | 'empty'
  | 'thinking'
  | 'missing_section'
  | 'too_long'
  | 'shrink'
  /** 亲密 / 偏好 / 要求板块不足旧档案的一半（可以简化旧内容，不能整块删掉） */
  | 'guarded_shrink'
  /** 先整理时剧情板块少于原来 40%、状态板块少于 70%（整块被删） */
  | 'over_condensed';

export type StoryMemoryValidation =
  | { ok: true; content: string }
  | { ok: false; reason: StoryMemoryRejection };

const SHRINK_CHECK_MIN_OLD_CHARS = 800;
/** 旧档案到了硬上限的六成以上，接近上限的并入本来就要大幅压缩（告诉模型的字数打七折），不检查 */
const SHRINK_CHECK_MAX_FILL = 0.6;
const MIN_RETAINED_RATIO = 0.7;

export function stripCodeFence(text: string): string {
  const trimmed = text.trim();
  const fenced = /^(`{3,}|~{3,})[^\n]*\n([\s\S]*?)\n\1\s*$/.exec(trimmed);
  return (fenced ? fenced[2]! : trimmed).trim();
}

export function validateStoryMemory(input: {
  output: string;
  sections: string[];
  maxChars: number;
  oldMemory: string | null;
  /** 先整理（condense）本来就要变短，不做整体缩水检查；守护板块照查 */
  allowShrink?: boolean;
}): StoryMemoryValidation {
  const content = stripCodeFence(input.output);
  if (!content) return { ok: false, reason: 'empty' };
  if (/<\/?think(?:ing)?\b/i.test(content)) return { ok: false, reason: 'thinking' };

  const lines = new Set(content.split(/\r?\n/).map((line) => line.trim()));
  if (input.sections.some((section) => !lines.has(section))) {
    return { ok: false, reason: 'missing_section' };
  }

  const chars = countChars(content);
  if (chars > input.maxChars) return { ok: false, reason: 'too_long' };

  const oldChars = input.oldMemory ? countChars(input.oldMemory) : 0;
  if (
    !input.allowShrink &&
    oldChars >= SHRINK_CHECK_MIN_OLD_CHARS &&
    oldChars < input.maxChars * SHRINK_CHECK_MAX_FILL &&
    chars < oldChars * MIN_RETAINED_RATIO
  ) {
    return { ok: false, reason: 'shrink' };
  }
  if (guardedShrink(input.oldMemory, content, input.sections)) {
    return { ok: false, reason: 'guarded_shrink' };
  }
  return { ok: true, content };
}
