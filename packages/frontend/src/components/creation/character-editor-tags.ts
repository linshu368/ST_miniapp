import { CUSTOM_TAG_MAX_LENGTH, TAG_LIMIT, TAG_SUGGESTIONS, TAGS } from './character-editor-fields';

/** 逗号、顿号、分号、换行都当作“写完一个”，粘贴一串也能一次拆开。 */
export const TAG_SEPARATOR = /[,，、;；\n]/;
const SUGGESTION_LIMIT = 10;

/** 去掉话题式的 #、合并空白；按字符（不是 UTF-16 单元）截到上限，避免切坏表情。 */
export function normalizeTag(raw: string): string {
  const cleaned = raw
    .replace(/^[#＃\s]+/, '')
    .replace(/\s+/g, ' ')
    .trim();
  return Array.from(cleaned).slice(0, CUSTOM_TAG_MAX_LENGTH).join('').trim();
}

/**
 * 把输入框里的文字并进已选标签：与预设同名（不分大小写）时用预设原写法，
 * 已选过的跳过，到上限就停。shared 校验对重复是区分大小写的，这里统一按不区分处理。
 */
export function addTags(current: readonly string[], raw: string): string[] {
  const next = [...current];
  for (const part of raw.split(TAG_SEPARATOR)) {
    const tag = normalizeTag(part);
    if (!tag) continue;
    const lower = tag.toLowerCase();
    const canonical = TAGS.find((preset) => preset.toLowerCase() === lower) ?? tag;
    if (next.some((value) => value.toLowerCase() === lower)) continue;
    if (next.length >= TAG_LIMIT) break;
    next.push(canonical);
  }
  return next;
}

/** 空输入给常用标签；有输入时按包含匹配，预设排前面，已选的不再出现。 */
export function tagSuggestions(query: string, selected: readonly string[]): string[] {
  const taken = new Set(selected.map((tag) => tag.toLowerCase()));
  const q = normalizeTag(query).toLowerCase();
  const pool = q ? [...TAGS, ...TAG_SUGGESTIONS] : TAG_SUGGESTIONS;
  return pool
    .filter((tag) => !taken.has(tag.toLowerCase()) && (!q || tag.toLowerCase().includes(q)))
    .slice(0, SUGGESTION_LIMIT);
}
