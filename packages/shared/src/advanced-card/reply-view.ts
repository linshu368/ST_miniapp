/**
 * 一条回复怎么显示（春水实测）：完整网页进独立小网页，成块的 HTML 单独一段，其余按正文排版。
 * 这里只切段，不转换也不过滤；过滤在前端，任何一段都不能不过滤就插进页面。
 */
export interface AdvancedReplySegment {
  kind: 'text' | 'html' | 'page';
  source: string;
}

const PAGE_START = /<!doctype\s+html|<html[\s>]/i;
const LEADING_STYLE = /^\s*<style[\s>]/i;
const WHOLE_FENCE = /^\s*(`{3,}|~{3,})[^\n]*\n([\s\S]*?)\n?\1\s*$/;
const FENCE_LINE = /^\s{0,3}(`{3,}|~{3,})/;
const VOID_TAGS = new Set(
  'area base br col embed hr img input link meta param source track wbr'.split(' ')
);
/** 出现在行首也算正文的一部分；其余标签（包括不认识的）在行首就自成一段 */
const INLINE_TAGS = new Set(
  'a abbr b bdi bdo br cite code data del dfn em font i img input ins kbd label mark q ruby s samp small span strong sub sup time u var wbr'.split(
    ' '
  )
);

/** 浏览器和我们都原样留着的标签；不在里面的，显示时都换成了 div */
export const KNOWN_HTML_TAGS = new Set(
  (
    'a abbr address article aside audio b bdi bdo big blockquote body br button canvas caption center cite code col ' +
    'colgroup data dd del details dfn div dl dt em fieldset figcaption figure font footer form h1 h2 h3 h4 h5 h6 ' +
    'header hr html i iframe img input ins kbd label legend li link main mark menu nav ol optgroup option output p ' +
    'picture pre q rp rt ruby s samp script section select small source span strike strong style sub summary sup ' +
    'svg table tbody td template textarea tfoot th thead time title tr track tt u ul var video wbr ' +
    'circle clippath defs ellipse filter foreignobject g image line lineargradient mask path pattern polygon ' +
    'polyline radialgradient rect stop symbol text textpath tspan use'
  ).split(' ')
);

interface Tag {
  name: string;
  start: number;
  end: number;
  closing: boolean;
  selfClosed: boolean;
}

/** 从 from 起的下一个标签；标签名允许中文（作者常拿来做自己的标记）。写到一半没有 `>` 的返回 end = -1。 */
function nextTag(text: string, from: number): Tag | null {
  const pattern = /<(\/?)([^\s<>/!?"'=\d.,，。！？][^\s<>/"'=]*)/g;
  pattern.lastIndex = from;
  const match = pattern.exec(text);
  if (!match) return null;
  let quote = '';
  let index = pattern.lastIndex;
  for (; index < text.length; index += 1) {
    const char = text[index]!;
    if (quote) {
      if (char === quote) quote = '';
    } else if (char === '"' || char === "'") quote = char;
    else if (char === '>') break;
  }
  const closed = index < text.length;
  return {
    name: match[2]!.toLowerCase(),
    start: match.index,
    end: closed ? index + 1 : -1,
    closing: match[1] === '/',
    selfClosed: closed && text[index - 1] === '/',
  };
}

/** 标签的结束位置（含结束标签）；没闭合返回 -1。只数同名标签，里面漏写的 </p> 之类不影响。 */
function closeOf(text: string, open: Tag): number {
  if (open.end < 0) return -1;
  if (open.selfClosed || VOID_TAGS.has(open.name)) return open.end;
  if (open.name === 'style' || open.name === 'script') {
    const close = text.toLowerCase().indexOf(`</${open.name}`, open.end);
    const end = close < 0 ? -1 : text.indexOf('>', close);
    return end < 0 ? -1 : end + 1;
  }
  let depth = 1;
  for (let tag = nextTag(text, open.end); tag; tag = nextTag(text, tag.end)) {
    if (tag.end < 0) return -1;
    if (tag.name !== open.name || tag.selfClosed) continue;
    depth += tag.closing ? -1 : 1;
    if (depth === 0) return tag.end;
  }
  return -1;
}

/** 代码块占的范围；没写完的代码块一直算到结尾。 */
function fencedRanges(text: string): Array<[number, number]> {
  const ranges: Array<[number, number]> = [];
  let open: { marker: string; start: number } | null = null;
  let offset = 0;
  for (const line of text.split('\n')) {
    const marker = FENCE_LINE.exec(line)?.[1];
    if (marker) {
      if (!open) open = { marker, start: offset };
      else if (marker[0] === open.marker[0] && marker.length >= open.marker.length) {
        ranges.push([open.start, offset + line.length]);
        open = null;
      }
    }
    offset += line.length + 1;
  }
  if (open) ranges.push([open.start, text.length]);
  return ranges;
}

const fenceAt = (ranges: Array<[number, number]>, index: number) =>
  ranges.find(([start, end]) => index >= start && index < end);

function pageStart(text: string, fences: Array<[number, number]>): number {
  const pattern = new RegExp(PAGE_START.source, 'gi');
  for (let match = pattern.exec(text); match; match = pattern.exec(text))
    if (!fenceAt(fences, match.index)) return match.index;
  return -1;
}

export function splitAdvancedReply(raw: string): AdvancedReplySegment[] {
  const text = raw.trim();
  if (!text) return [];
  if (LEADING_STYLE.test(text)) return [{ kind: 'page', source: text }];
  const inFence = WHOLE_FENCE.exec(text)?.[2]?.trim();
  if (inFence && inFence.search(PAGE_START) === 0) return [{ kind: 'page', source: inFence }];
  const fences = fencedRanges(text);
  const page = pageStart(text, fences);
  const body = withoutComments(page < 0 ? text : text.slice(0, page));
  const segments = splitBlocks(body, fencedRanges(body));
  if (page >= 0) segments.push({ kind: 'page', source: text.slice(page).trim() });
  return segments;
}

/**
 * 去掉注释：作者常让模型先在里面打草稿，玩家本来就看不到。要赶在切段之前，
 * 否则草稿里的空行和标签会把它切开，后半截当成正文露出来，紧跟着的面板也被拆散。
 */
function withoutComments(source: string): string {
  let text = source;
  let cursor = 0;
  const hasFence = /`{3}|~{3}/.test(source);
  for (;;) {
    const start = text.indexOf('<!--', cursor);
    if (start < 0) return text;
    const fence = hasFence ? fenceAt(fencedRanges(text), start) : undefined;
    if (fence) {
      cursor = fence[1];
      continue;
    }
    const end = text.indexOf('-->', start + 2);
    if (end < 0) {
      // 没写完的注释浏览器会一直藏到结尾；夹在一行中间的多半只是提到这个符号，照常显示
      const lineStart = text.lastIndexOf('\n', start) + 1;
      return text.slice(lineStart, start).trim() ? text : text.slice(0, start);
    }
    text = text.slice(0, start) + text.slice(end + 3);
    cursor = start;
  }
}

function splitBlocks(text: string, fences: Array<[number, number]>): AdvancedReplySegment[] {
  const segments: AdvancedReplySegment[] = [];
  const push = (kind: 'text' | 'html', source: string) => {
    if (source.trim()) segments.push({ kind, source: source.trim() });
  };
  let textFrom = 0;
  let cursor = 0;
  for (;;) {
    const tag = nextTag(text, cursor);
    if (!tag) break;
    const fence = fenceAt(fences, tag.start);
    const lineStart = text.lastIndexOf('\n', tag.start - 1) + 1;
    const startsLine = !text.slice(Math.max(lineStart, textFrom), tag.start).trim();
    // 中文名的标记不是 HTML，按普通文字显示
    const isHtml = /^[a-z][\w:-]*$/.test(tag.name);
    if (fence) cursor = fence[1];
    else if (tag.closing || !isHtml || !startsLine || INLINE_TAGS.has(tag.name))
      cursor = tag.end < 0 ? tag.start + 1 : tag.end;
    else {
      const end = closeOf(text, tag);
      push('text', text.slice(textFrom, tag.start));
      push('html', text.slice(tag.start, end < 0 ? undefined : end));
      if (end < 0) return segments;
      textFrom = end;
      cursor = end;
    }
  }
  push('text', text.slice(textFrom));
  return segments;
}

/** 作者常把整篇正文包在这几种容器里，等它闭合才显示就要对着空白等到写完 */
const LIVE_CONTAINERS = new Set('div section article main'.split(' '));
const MAX_LIVE_DEPTH = 6;

/** 包住整篇回复的自造标签：前面没有别的内容。思考草稿不算，写完再说。 */
const isShell = (text: string, tag: Tag): boolean =>
  /^[a-z][\w:-]*$/.test(tag.name) &&
  !KNOWN_HTML_TAGS.has(tag.name) &&
  !/^think/.test(tag.name) &&
  !withoutComments(text.slice(0, tag.start)).trim();

/**
 * 还在写的时候先显示到哪里：停在第一个没闭合的标签前，闭合了再整块出现；完整网页等全部写完。
 * 没闭合的容器例外，里面写完一段就显示一段；一开头就是作者自造的标签（风月的 `<ai>`）也算，那是整篇的外壳。
 * 卡里有文本规则时（live = false）不这样，规则要拿到整块才能替换。
 * 中文名的标记也先藏住，它们多半要等文本规则整体替换；注释玩家看不到，写到一半也不能露出来。
 */
export function visibleStreamingReply(text: string, live = true): string {
  if (LEADING_STYLE.test(text)) return '';
  const fences = fencedRanges(text);
  if (/^\s*(`{3,}|~{3,})/.test(text) && PAGE_START.test(text)) return '';
  const page = pageStart(text, fences);
  const visible = page < 0 ? text : text.slice(0, page);
  let cursor = 0;
  let depth = 0;
  for (;;) {
    const tag = nextTag(visible, cursor);
    const comment = visible.indexOf('<!--', cursor);
    if (comment >= 0 && (!tag || comment < tag.start) && !fenceAt(fences, comment)) {
      const end = visible.indexOf('-->', comment);
      if (end < 0) return visible.slice(0, comment);
      cursor = end + 3;
      continue;
    }
    if (!tag) break;
    const fence = fenceAt(fences, tag.start);
    if (fence) {
      cursor = fence[1];
      continue;
    }
    if (tag.closing) {
      if (tag.end < 0) return visible.slice(0, tag.start);
      cursor = tag.end;
      continue;
    }
    const end = closeOf(visible, tag);
    if (end >= 0) {
      cursor = end;
      continue;
    }
    const container = LIVE_CONTAINERS.has(tag.name) || isShell(visible, tag);
    const enter = live && tag.end > 0 && container && depth < MAX_LIVE_DEPTH;
    if (!enter) return visible.slice(0, tag.start);
    depth += 1;
    cursor = tag.end;
  }
  // 容器里的字按行出现：整块要重新排版，逐字重排在慢手机上会卡
  if (depth) return visible.slice(0, Math.max(cursor, visible.lastIndexOf('\n') + 1));
  // 刚写出「<」或「<!DOC」，还不知道是什么
  return visible.replace(/<(?:[/!][^<>]*)?$/, '');
}
