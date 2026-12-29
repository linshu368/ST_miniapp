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
export function applyEdits(
  current: string,
  output: string,
  rewrite: (added: string) => string = (added) => added
): { content: string; edits: number } {
  const content = lf(current);
  const spans: Span[] = [];
  for (const [, original = '', replacement = ''] of lf(output).matchAll(EDIT)) {
    if (MARKER.test(original) || MARKER.test(replacement))
      throw new AssistOutputError('edit_malformed');
    const text = rewrite(replacement.replace(/\n$/, ''));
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

const TOKEN =
  '(?:background|foreground|card|card-foreground|secondary|secondary-foreground|primary|primary-foreground|muted|muted-foreground|border|accent|accent-foreground)';
const TOKENS = new RegExp(
  String.raw`(--${TOKEN}\s*:\s*)#([\da-f]{6}|[\da-f]{3})(?=\s*(?:!important\s*)?(?:[;}\n]|$))`,
  'gi'
);
/** 直接当颜色引用的地方；已经包在 hsl() 里的、互相赋值的不算 */
const TOKEN_USES = new RegExp(
  String.raw`(?<!hsla?\(\s*)(?<!--${TOKEN}\s*:\s*)var\(\s*(--${TOKEN})\s*(?:,[^()]*)?\)`,
  'gi'
);

/**
 * 对话页的这组色值存的是「色相 饱和度% 亮度%」。模型写这种格式常出错，让它写 #rrggbb，这里换算。
 * 它还会写 background: var(--background)，这种格式直接当颜色用整条作废，页面退回我们的底色，
 * 白天看着凑合、夜间字就没了，所以引用处一并包上 hsl()。只用在模型新写的部分。
 */
export function hexTokens(css: string): string {
  return css.replace(TOKEN_USES, 'hsl(var($1))').replace(TOKENS, (_, name: string, hex: string) => {
    const full = hex.length === 3 ? [...hex].map((digit) => digit + digit).join('') : hex;
    const [r = 0, g = 0, b = 0] = [0, 2, 4].map((at) => parseInt(full.slice(at, at + 2), 16) / 255);
    const max = Math.max(r, g, b);
    const spread = max - Math.min(r, g, b);
    const light = max - spread / 2;
    const saturation = spread ? spread / (1 - Math.abs(2 * light - 1)) : 0;
    let hue = 0;
    if (spread && max === r) hue = ((g - b) / spread + 6) % 6;
    else if (spread && max === g) hue = (b - r) / spread + 2;
    else if (spread) hue = (r - g) / spread + 4;
    const tenth = (value: number) => Math.round(value * 10) / 10;
    return `${name}${tenth(hue * 60)} ${tenth(saturation * 100)}% ${tenth(light * 100)}%`;
  });
}

const OUTSIDE = String.raw`((?:https?:)?\/\/[^"'\s)>]+)`;
const IMPORTS = new RegExp(String.raw`@import\s+(?:url\()?\s*["']?${OUTSIDE}[^;\n]*;?`, 'gi');
const LOADERS = new RegExp(
  String.raw`<(link|script|img|iframe|source|audio|video)\b[^>]*?\s(?:src|href)\s*=\s*["']?${OUTSIDE}[^>]*>(?:\s*<\/(?:script|iframe|audio|video)\s*>)?`,
  'gi'
);
const URLS = new RegExp(String.raw`url\(\s*["']?${OUTSIDE}["']?\s*\)`, 'gi');

/**
 * 模型会凭空编图片和字体的地址：多半打不开，打得开也是让玩家的手机去连陌生网站。
 * 作者自己给过的（原内容里有，或这次说的话里带着）才留。只用在模型新写的部分。
 */
export function dropNewLinks(added: string, known: string): string {
  return added
    .replace(IMPORTS, (whole, url: string) => (known.includes(url) ? whole : ''))
    .replace(LOADERS, (whole, _tag, url: string) => (known.includes(url) ? whole : ''))
    .replace(URLS, (whole, url: string) => (known.includes(url) ? whole : 'none'));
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
