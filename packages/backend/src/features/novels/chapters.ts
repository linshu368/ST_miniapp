/**
 * 导入与读取共用的纯函数：分章、接回硬折行、开篇简介、试读、分章指纹。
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

/** 段落能在这里结束的行尾：以这些字符结尾的行不当作被折断 */
const PARAGRAPH_END = /[。！？!?…」”』"’）)】～~—]$/;
/** 折行宽度至少 20 个汉字（显示宽度 40），再短的整齐行多半是诗句、对白 */
const MIN_WRAP_WIDTH = 40;
const WRAP_MIN_LINES = 5;
const WRAP_MIN_SHARE = 0.08;

/** 显示宽度：全角 2、半角 1。来源网站按这个宽度折行，按字数算会被夹杂的半角字符打乱 */
function displayWidth(line: string): number {
  let width = 0;
  for (const ch of line) width += (ch.codePointAt(0) ?? 0) > 0xff ? 2 : 1;
  return width;
}

/** 停在半句、宽度 ≥40 的行里出现得足够多的宽度，就是这本书的折行宽度（常见两种并存，如 66 和 70） */
function wrapWidths(lines: readonly string[]): number[] {
  const counts = new Map<number, number>();
  for (const line of lines) {
    const width = displayWidth(line);
    if (width >= MIN_WRAP_WIDTH && !PARAGRAPH_END.test(line))
      counts.set(width, (counts.get(width) ?? 0) + 1);
  }
  const floor = Math.max(WRAP_MIN_LINES, lines.length * WRAP_MIN_SHARE);
  return [...counts].filter(([, n]) => n >= floor).map(([width]) => width);
}

/**
 * 把来源网站的定宽硬折行接回去：约四成导入的书原文每 33 或 35 个汉字强制换行，
 * 按换行分段会在手机上半行处断开。宽度贴着折行宽度（-2..+1，避头尾会让行短一两个字）
 * 且停在半句的行，和下一行接上；下一行是空行或章节标题时不接。
 * 没有折行宽度（排版正常的书）原样返回。导入分章前和读取章节时都会调用；对已接过的正文再调用，
 * 最多再接上少量同样停在半句、贴着折行宽度的行。
 */
export function reflowHardWraps(text: string): string {
  const lines = text.split('\n');
  const widths = wrapWidths(lines.map((line) => line.trim()).filter(Boolean));
  if (!widths.length) return text;
  let out = '';
  let carry = false;
  lines.forEach((line, i) => {
    const trimmed = line.trim();
    const join = carry && trimmed !== '' && !(HEADING.test(trimmed) && trimmed.length <= 30);
    out += join ? trimmed : `${i > 0 ? '\n' : ''}${line}`;
    const width = displayWidth(trimmed);
    carry =
      trimmed !== '' &&
      !PARAGRAPH_END.test(trimmed) &&
      widths.some((w) => width >= w - 2 && width <= w + 1);
  });
  return out;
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
  // 先接回硬折行：否则切点会落在折行处，章节停在半句
  const text = reflowHardWraps(normalizeText(raw));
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
