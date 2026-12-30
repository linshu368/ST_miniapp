import { closingBrace, findOutside, skipToken, splitSelectors } from '@miniapp/shared';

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
  /** 整张卡的样式才给，见 stage-css.ts */
  stage?: StageScope;
  /** 作者写的 1rem 是多少像素；不给就跟着我们的页面走 */
  remPx?: number;
}

/** 春水全站的 1rem 是 18px，不是浏览器默认的 16px，作者的面板是照它排的 */
export const CHUNSHUI_REM_PX = 18;

export const remToPx = (declarations: string, remPx: number | undefined): string =>
  remPx === undefined
    ? declarations
    : declarations.replace(
        /(^|[^\w.#-])(-?(?:\d+(?:\.\d+)?|\.\d+))rem(?![\w-])/gi,
        (_, before: string, value: string) =>
          `${before}${Number((Number(value) * remPx).toFixed(3))}px`
      );

export interface StageScope {
  /** 没点名部件的规则（`button`、`.x`）只管这一块 */
  area: string;
  /** `body::before`、`body.x` 这类带条件的整页写法落在这里 */
  page: string;
  /** 光写给 `body`、`:root` 的规则 */
  pageRule: (body: string) => string;
}

/** 里面还是普通规则，继续往里改 */
const GROUP_RULES = new Set(['media', 'supports', 'layer', 'starting-style']);
/** 里面不是选择器，原样放行 */
const PLAIN_RULES = new Set(['keyframes', '-webkit-keyframes', 'font-face', 'property']);

const ROOT = /^(?::root|html|body)(?![\w-])/i;
const ONLY_ROOT = /^(?:(?::root|html|body)(?![\w-])[\s>]*)+$/i;
/** 点名了对话页的部件；输入框的 id 是我们定的，不加前缀 */
const PART = /^(?:\.bd-|#bd-chat-input(?![\w-]))/;

function scopeSelector(selector: string, { scope, idPrefix, stage }: ScopeCssOptions): string {
  // 清零一类的通配规则不抬高优先级，否则顶栏和输入框的间距会一起没掉
  if (/^\*(?:::?[\w-]+)?$/.test(selector)) {
    const within = stage?.area ?? scope;
    return `:where(${within}) ${selector}${selector === '*' ? `, :where(${within})` : ''}`;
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
  const home =
    !stage || PART.test(rest) ? scope : rooted && (qualifiers || !rest) ? stage.page : stage.area;
  rest = rewriteIds(rest, idPrefix);
  if (!rooted) return `${home} ${rest}`;
  return `${home}${qualifiers}${rest ? ` ${rest}` : ''}`;
}

function rewriteIds(selector: string, prefix?: string): string {
  let result = '';
  for (let index = 0; index < selector.length; ) {
    const id = /^#((?:\\.|[\w-]|[^\0-\x7f])+)/.exec(selector.slice(index))?.[1];
    const next = id ? index + id.length + 1 : Math.max(skipToken(selector, index), index + 1);
    if (!id || id === 'bd-chat-input') result += selector.slice(index, next);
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
    const atRule = /^@([\w-]+)/.exec(prelude)?.[1]?.toLowerCase();
    const inner = css.slice(stop + 1, end);
    // 里面还是规则的留到下一层再换，`@media` 的条件不跟着换
    const body = atRule && GROUP_RULES.has(atRule) ? inner : remToPx(inner, options.remPx);
    index = end + 1;
    if (!atRule) {
      const written = splitSelectors(prelude);
      const { stage } = options;
      const isPage = (part: string) => stage !== undefined && ONLY_ROOT.test(part);
      if (stage && written.some(isPage)) rules.push(stage.pageRule(body));
      const selectors = written
        .filter((part) => !isPage(part))
        .map((part) => scopeSelector(part, options));
      if (selectors.length)
        rules.push(`${selectors.join(', ')} {${nestedBody(body, options.idPrefix)}}`);
    } else if (GROUP_RULES.has(atRule)) {
      rules.push(`${prelude} {${scopeAdvancedCss(body, options)}}`);
    } else if (PLAIN_RULES.has(atRule)) rules.push(`${prelude} {${body}}`);
  }
  return rules.join('\n');
}
