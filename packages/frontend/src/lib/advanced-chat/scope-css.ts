/**
 * 把作者写的 CSS 限定在指定范围里，并抬高优先级（春水实测如此）。
 * 只改选择器，花括号里的内容原样保留；按文本处理而不走 CSSOM，
 * 因为浏览器读回 `background: var(--x)` 加后续单项时会丢值，作者的样式会悄悄坏掉。
 */
export interface ScopeCssOptions {
  /** 作用域选择器，例如 `#advanced-chat` */
  scope: string;
  /** 本条消息里元素 id 加过的前缀，#id 按它改；作品 CSS 管所有消息，不给就按结尾认（春水同样） */
  idPrefix?: string;
}

/** 里面还是普通规则，继续往里改 */
const GROUP_RULES = new Set(['media', 'supports', 'layer', 'starting-style']);
/** 里面不是选择器，原样放行 */
const PLAIN_RULES = new Set(['keyframes', '-webkit-keyframes', 'font-face', 'property']);

/** 从 index 处的引号、注释、url(...) 或转义整个跳过去，返回下一个位置；都不是就返回 index。 */
function skipToken(css: string, index: number): number {
  const char = css[index];
  if (char === '\\') return Math.min(index + 2, css.length);
  if (char === '/' && css[index + 1] === '*') {
    const end = css.indexOf('*/', index + 2);
    return end < 0 ? css.length : end + 2;
  }
  if (char === '"' || char === "'") {
    for (let at = index + 1; at < css.length; at += 1) {
      if (css[at] === '\\') at += 1;
      else if (css[at] === char) return at + 1;
      // 没配对的引号到行尾为止，和浏览器一致
      else if (css[at] === '\n') return at;
    }
    return css.length;
  }
  if ((char === 'u' || char === 'U') && /^url\(\s*[^\s"']/i.test(css.slice(index, index + 24))) {
    const end = css.indexOf(')', index);
    return end < 0 ? css.length : end + 1;
  }
  return index;
}

/** 找到 stops 里的某个字符（不进括号、引号、注释）；没有返回 -1。 */
function findOutside(css: string, from: number, stops: string): number {
  let depth = 0;
  for (let index = from; index < css.length; ) {
    const next = skipToken(css, index);
    if (next > index) {
      index = next;
      continue;
    }
    const char = css[index]!;
    if (depth === 0 && stops.includes(char)) return index;
    if (char === '(' || char === '[') depth += 1;
    else if (char === ')' || char === ']') depth = Math.max(0, depth - 1);
    index += 1;
  }
  return -1;
}

/** 与 open 处的 `{` 配对的 `}`；没写完就算到结尾。 */
function closingBrace(css: string, open: number): number {
  let depth = 0;
  for (let index = open; index < css.length; ) {
    const next = skipToken(css, index);
    if (next > index) {
      index = next;
      continue;
    }
    if (css[index] === '{') depth += 1;
    else if (css[index] === '}') {
      depth -= 1;
      if (depth === 0) return index;
    }
    index += 1;
  }
  return css.length;
}

function splitSelectors(list: string): string[] {
  const parts: string[] = [];
  let from = 0;
  for (let comma = findOutside(list, 0, ','); comma >= 0; comma = findOutside(list, from, ',')) {
    parts.push(list.slice(from, comma));
    from = comma + 1;
  }
  parts.push(list.slice(from));
  return parts.map((part) => part.trim()).filter(Boolean);
}

const ROOT = /^(?::root|html|body)(?![\w-])/i;

function scopeSelector(selector: string, { scope, idPrefix }: ScopeCssOptions): string {
  // 清零一类的通配规则不抬高优先级，否则顶栏和输入框的间距会一起没掉
  if (/^\*(?:::?[\w-]+)?$/.test(selector)) {
    return `:where(${scope}) ${selector}${selector === '*' ? `, :where(${scope})` : ''}`;
  }
  let rest = selector;
  let qualifiers = '';
  let rooted = false;
  while (ROOT.test(rest)) {
    rooted = true;
    rest = rest.replace(ROOT, '');
    const end = findOutside(rest, 0, ' \n\t>+~');
    qualifiers += end < 0 ? rest : rest.slice(0, end);
    rest = end < 0 ? '' : rest.slice(end).trim();
    if (/^>\s*(?::root|html|body)(?![\w-])/i.test(rest)) rest = rest.slice(1).trim();
  }
  rest = rewriteIds(rest, idPrefix);
  if (!rooted) return `${scope} ${rest}`;
  return `${scope}${qualifiers}${rest ? ` ${rest}` : ''}`;
}

function rewriteIds(selector: string, prefix?: string): string {
  let result = '';
  for (let index = 0; index < selector.length; ) {
    const id = /^#((?:\\.|[\w-]|[^\0-\x7f])+)/.exec(selector.slice(index))?.[1];
    const next = id ? index + id.length + 1 : Math.max(skipToken(selector, index), index + 1);
    if (!id) result += selector.slice(index, next);
    else result += prefix ? `#${prefix}${id}` : `[id$="-${id}" i]`;
    index = next;
  }
  return result;
}

/**
 * 嵌套规则本来就只对外层选中的元素生效，唯一的例外是把 `&` 藏进函数里（`body:has(&) .x`），
 * 那样能选到作用域外面，比如藏掉返回键，所以去掉。
 */
function nestedBody(body: string, idPrefix?: string): string {
  let result = '';
  for (let index = 0; index < body.length; ) {
    const stop = findOutside(body, index, '{;');
    if (stop < 0) return result + body.slice(index);
    if (body[stop] === ';' || /^\s*--/.test(body.slice(index, stop))) {
      const end = body[stop] === ';' ? stop : closingBrace(body, stop);
      result += body.slice(index, end + 1);
      index = end + 1;
      continue;
    }
    const end = closingBrace(body, stop);
    const prelude = body.slice(index, stop).trim();
    const inner = nestedBody(body.slice(stop + 1, end), idPrefix);
    index = end + 1;
    const atRule = /^@([\w-]+)/.exec(prelude)?.[1]?.toLowerCase();
    if (atRule) {
      if (GROUP_RULES.has(atRule)) result += `${prelude} {${inner}}`;
      continue;
    }
    const selectors = splitSelectors(prelude)
      .filter((part) => !part.includes('&') || findOutside(part, 0, '&') >= 0)
      .map((part) => rewriteIds(part, idPrefix));
    if (selectors.length) result += `${selectors.join(', ')} {${inner}}`;
  }
  return result;
}

export function scopeAdvancedCss(css: string, options: ScopeCssOptions): string {
  const rules: string[] = [];
  for (let index = 0; index < css.length; ) {
    const stop = findOutside(css, index, '{};');
    if (stop < 0) break;
    const prelude = css
      .slice(index, stop)
      .replace(/\/\*[\s\S]*?\*\//g, ' ')
      .replace(/<!--|-->/g, ' ')
      .trim();
    // `@import`、`@charset` 这类单行规则和多写的 `}` 一律丢掉；`@layer a, b;` 只定顺序，留着
    if (css[stop] !== '{') {
      if (css[stop] === ';' && /^@layer\s/i.test(prelude)) rules.push(`${prelude};`);
      index = stop + 1;
      continue;
    }
    const end = closingBrace(css, stop);
    const body = css.slice(stop + 1, end);
    index = end + 1;
    const atRule = /^@([\w-]+)/.exec(prelude)?.[1]?.toLowerCase();
    if (!atRule) {
      const selectors = splitSelectors(prelude).map((part) => scopeSelector(part, options));
      if (selectors.length)
        rules.push(`${selectors.join(', ')} {${nestedBody(body, options.idPrefix)}}`);
    } else if (GROUP_RULES.has(atRule)) {
      rules.push(`${prelude} {${scopeAdvancedCss(body, options)}}`);
    } else if (PLAIN_RULES.has(atRule)) rules.push(`${prelude} {${body}}`);
  }
  return rules.join('\n');
}
