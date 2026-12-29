import { Script } from 'node:vm';
import type { AdvancedAssistTarget } from '@miniapp/shared';

/** 模型的输出用不上：原因只进日志，作者看到的是「没改成」 */
export class AssistOutputError extends Error {
  constructor(readonly reason: string) {
    super(reason);
    this.name = 'AssistOutputError';
  }
}

export const EDIT_FORMAT = {
  open: '<<<<<<< 原文',
  middle: '=======',
  close: '>>>>>>> 完',
} as const;

const EDIT = /^<{7} 原文[ \t]*\n([\s\S]*?)^={7}[ \t]*\n([\s\S]*?)^>{7} 完[ \t]*$/gm;
const MARKER = /^(?:<{7}|={7}|>{7})/m;

interface Span {
  start: number;
  end: number;
  text: string;
}

const lf = (text: string) => text.replace(/\r\n?/g, '\n');
const count = (text: string, part: string) => text.split(part).length - 1;

/** 模型常把行首空格抄错：一字不差找不到时，按去掉首尾空白的整行再找一次，仍要求只有一处。 */
function locateByLines(content: string, original: string): Omit<Span, 'text'> | null {
  const wanted = original.split('\n').map((line) => line.trim());
  const lines = content.split('\n');
  const trimmed = lines.map((line) => line.trim());
  const found: number[] = [];
  for (let at = 0; at + wanted.length <= lines.length && found.length < 2; at += 1)
    if (wanted.every((line, index) => trimmed[at + index] === line)) found.push(at);
  if (found.length !== 1) return null;
  const length = (rows: string[]) => rows.reduce((sum, row) => sum + row.length + 1, 0);
  const start = length(lines.slice(0, found[0]));
  return { start, end: start + length(lines.slice(found[0], found[0]! + wanted.length)) - 1 };
}

function locate(content: string, original: string): Omit<Span, 'text'> {
  if (!original.trim()) throw new AssistOutputError('edit_empty');
  const times = count(content, original);
  if (times > 1) throw new AssistOutputError('edit_ambiguous');
  if (times === 1) {
    const start = content.indexOf(original);
    return { start, end: start + original.length };
  }
  const lines = locateByLines(content, original);
  if (!lines) throw new AssistOutputError('edit_not_found');
  return lines;
}

/**
 * 把「原文 → 改成」逐段套回去。所有位置都按改之前的内容找，全部对得上才算数：
 * 宁可说没改成，也不能给作者一份改了一半的网页。
 */
export function applyEdits(current: string, output: string): { content: string; edits: number } {
  const content = lf(current);
  const spans: Span[] = [];
  for (const [, original = '', replacement = ''] of lf(output).matchAll(EDIT)) {
    if (MARKER.test(original) || MARKER.test(replacement))
      throw new AssistOutputError('edit_malformed');
    const text = replacement.replace(/\n$/, '');
    spans.push({ ...locate(content, original.replace(/\n$/, '')), text });
  }
  if (!spans.length) throw new AssistOutputError('no_edits');
  // 段数和开头标记对不上，说明有一段没写完整
  if (spans.length !== count(lf(output), EDIT_FORMAT.open))
    throw new AssistOutputError('edit_malformed');
  spans.sort((a, b) => a.start - b.start);
  let result = '';
  let at = 0;
  for (const { start, end, text } of spans) {
    if (start < at) throw new AssistOutputError('edit_overlap');
    result += content.slice(at, start) + text;
    at = end;
  }
  result += content.slice(at);
  if (result === content) throw new AssistOutputError('unchanged');
  return { content: result, edits: spans.length };
}

/** 从头写的整份内容，放在一个代码块里 */
export function readWhole(target: AdvancedAssistTarget, output: string): string {
  const kind = target === 'guide' ? 'html' : 'css';
  const text = new RegExp(`\`\`\`${kind}[ \\t]*\\n([\\s\\S]*?)\\n?\`\`\``)
    .exec(lf(output))?.[1]
    ?.trim();
  if (!text) throw new AssistOutputError('no_block');
  return text;
}

function bracesBalanced(css: string): boolean {
  let depth = 0;
  for (const [token] of css.matchAll(
    /\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|[{}]/g
  )) {
    if (token === '{') depth += 1;
    if (token === '}') depth -= 1;
    if (depth < 0) return false;
  }
  return depth === 0;
}

/** 只查写法对不对，不运行。模块脚本按另一套语法，不查。 */
function scriptsCompile(html: string): boolean {
  for (const [, attributes = '', code = ''] of html.matchAll(
    /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi
  )) {
    if (/\bsrc\s*=/i.test(attributes)) continue;
    const type = /\btype\s*=\s*["']?([^"'\s>]*)/i.exec(attributes)?.[1]?.toLowerCase();
    if (type && !/^(?:text|application)\/javascript$/.test(type)) continue;
    try {
      new Script(code);
    } catch {
      return false;
    }
  }
  return true;
}

/** 脚本少个括号，玩家点开始就没反应；花括号没配对，后面的样式全部失效。原来就这样的不拦。 */
export function assertUsable(target: AdvancedAssistTarget, before: string, after: string): void {
  if (target === 'css') {
    if (!bracesBalanced(after) && bracesBalanced(before))
      throw new AssistOutputError('css_unbalanced');
    if (
      /<\/?(?:style|script|html|body)\b/i.test(after) &&
      !/<\/?(?:style|script|html|body)\b/i.test(before)
    )
      throw new AssistOutputError('css_has_html');
    return;
  }
  if (!/<[a-z][\s\S]*>/i.test(after)) throw new AssistOutputError('html_missing');
  if (!scriptsCompile(after) && scriptsCompile(before))
    throw new AssistOutputError('script_syntax');
}
