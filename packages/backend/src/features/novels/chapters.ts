/**
 * 离线导入用的纯函数：分章、开篇简介、分章指纹。
 *
 * 分章：每章最多 max 字。n = ceil(总字数 / max)，目标长度 = 总字数 / n（章节长短均匀），
 * 在目标附近找段落边界切；找不到就在目标附近的句末（。！？…」”）切；还不行在目标处硬切（不拆代理对）。
 * 字数按 JS 字符串长度算：CJK 与 Postgres char_length 相同，emoji 等会多算 1，只会更保守。
 */
import { createHash } from 'node:crypto';

export const MAX_CHAPTER_CHARS = 10_000;
const SENTENCE_END = /[。！？!?…」”』"]/;
const HEADING =
  /^(第[0-9０-９零〇一二三四五六七八九十百千两]+[章节回卷部集]|序章|序言|楔子|引子|前言|正文|chapter\s*\d+)/i;

export function normalizeText(raw: string): string {
  return raw
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t　]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function isHighSurrogate(code: number) {
  return code >= 0xd800 && code <= 0xdbff;
}

/** 在 (minEnd, hardEnd] 里找离 ideal 最近的切点 */
function findCut(text: string, start: number, ideal: number, hardEnd: number): number {
  const minEnd = start + Math.floor((hardEnd - start) / 2);
  const back = text.lastIndexOf('\n', ideal);
  const forward = text.indexOf('\n', ideal);
  const candidates = [back, forward].filter((i) => i > minEnd && i <= hardEnd);
  if (candidates.length) {
    return candidates.reduce((best, i) =>
      Math.abs(i - ideal) < Math.abs(best - ideal) ? i : best
    );
  }
  // 没有段落边界：从目标位置向两边找最近的句末，保持各章长短均匀（从上限往回找会留下很短的尾章）
  for (let d = 0; ideal - d > minEnd || ideal + d <= hardEnd; d++) {
    const back = ideal - d;
    const forward = ideal + d;
    if (back > minEnd && SENTENCE_END.test(text.charAt(back - 1))) return back;
    if (forward <= hardEnd && SENTENCE_END.test(text.charAt(forward - 1))) return forward;
  }
  return isHighSurrogate(text.charCodeAt(ideal - 1)) ? ideal - 1 : ideal;
}

export function splitChapters(raw: string, max = MAX_CHAPTER_CHARS): string[] {
  const text = normalizeText(raw);
  if (!text) return [];
  const total = text.length;
  const target = Math.ceil(total / Math.ceil(total / max));
  const chapters: string[] = [];
  let start = 0;
  while (start < total) {
    if (total - start <= max) {
      chapters.push(text.slice(start).trim());
      break;
    }
    // 给剩下的部分至少留半章：避免切在接近上限的大段末尾、只剩几十字的尾章
    const hardEnd = Math.min(start + max, total - Math.floor(target / 2));
    const cut = findCut(text, start, Math.min(start + target, hardEnd), hardEnd);
    chapters.push(text.slice(start, cut).trim());
    start = cut;
  }
  return chapters.filter(Boolean);
}

/** 自检：每章 1–max 字、非空白字符一个不少 */
export function verifyChapters(raw: string, chapters: string[], max = MAX_CHAPTER_CHARS): boolean {
  if (!chapters.length || chapters.some((c) => c.length < 1 || c.length > max)) return false;
  return chapters.join('').replace(/\s/g, '') === normalizeText(raw).replace(/\s/g, '');
}

/** 简介：正文前 limit 字（按字符计），跳过开头的书名行与章节标题行，空白折叠为一个空格 */
export function openingSummary(raw: string, titles: readonly string[], limit = 100): string {
  const lines = normalizeText(raw)
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  let i = 0;
  while (i < lines.length && i < 5) {
    const line = lines[i] ?? '';
    const titleLine = titles.some((t) => t && line.includes(t) && line.length <= t.length + 10);
    if (!(titleLine || (HEADING.test(line) && line.length <= 30))) break;
    i++;
  }
  const body = lines.slice(i).join(' ').replace(/\s+/g, ' ');
  return Array.from(body).slice(0, limit).join('');
}

/**
 * 试读：从开头起整段整段地给，总字数不超过 limit。
 * 下一段放不下时：已给的太少（不到 limit 的 70%，或一段都没有）就把这一段截到预算内最后一个句末，
 * 没有句末就在预算处硬截（不拆代理对）；否则停在上一段结尾，读起来是完整的一段。
 */
export function trialParagraphs(
  paragraphs: readonly string[],
  limit: number
): { paragraphs: string[]; chars: number } {
  const out: string[] = [];
  let used = 0;
  for (const paragraph of paragraphs) {
    if (used + paragraph.length <= limit) {
      out.push(paragraph);
      used += paragraph.length;
      continue;
    }
    const room = limit - used;
    if (out.length === 0 || used < limit * 0.7) {
      let cut = 0;
      for (let i = room; i > 0; i--) {
        if (SENTENCE_END.test(paragraph.charAt(i - 1))) {
          cut = i;
          break;
        }
      }
      if (cut === 0) cut = isHighSurrogate(paragraph.charCodeAt(room - 1)) ? room - 1 : room;
      if (cut > 0) {
        out.push(paragraph.slice(0, cut));
        used += cut;
      }
    }
    break;
  }
  return { paragraphs: out, chars: used };
}

/** 分章指纹：分章方式或正文任一变化都会变 */
export function chapterFingerprint(chapters: readonly string[]): string {
  return createHash('sha256').update(chapters.join('\u0000')).digest('hex');
}
