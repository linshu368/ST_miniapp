import { closingBrace, findOutside, KNOWN_HTML_TAGS, splitSelectors } from '@miniapp/shared';

/**
 * 风月的样式换成我们对话页（和春水同名）的写法，只改选择器和落点，其余一字不动：
 *   1. 作者让回复套一层自造标签（`<ai>`），样式全写成 `ai details`；我们把自造标签换成 div，名字留在 data-custom-tag。
 *   2. `#customized-*`、`#ai-*` 是风月的部件，只收能确定指哪个部件的；操作按钮不对应——
 *      风月是一排小图标，我们是带字的按钮，套上去会挤成一团。
 *   3. `.dark .x` 在春水和我们这里都不生效，`.x:is(.dark *)` 才行。
 */
export function fengyueCss(css: string): string {
  let result = '';
  for (let index = 0; index < css.length; ) {
    const stop = findOutside(css, index, '{;}');
    if (stop < 0) return result + css.slice(index);
    if (css[stop] !== '{') {
      result += css.slice(index, stop + 1);
      index = stop + 1;
      continue;
    }
    const end = closingBrace(css, stop);
    result += convertRule(css.slice(index, stop), css.slice(stop + 1, end));
    index = end + 1;
  }
  return result;
}

function convertRule(prelude: string, body: string): string {
  const lead = /^(?:\s|\/\*(?:[^*]|\*(?!\/))*\*\/)*/.exec(prelude)![0];
  const list = prelude.slice(lead.length);
  if (/^@(?:-webkit-)?keyframes\b/i.test(list)) return `${prelude}{${body}}`;
  // 里面可能还有规则：@media，或直接写在外层规则里的嵌套
  const inner = fengyueCss(body);
  if (list.startsWith('@')) return `${prelude}{${inner}}`;
  const source = splitSelectors(list);
  const selectors = source.map(convertSelector);
  const same = selectors.every(
    (selector, at) => selector === source[at] && !has(INPUT)(selector) && !has(SEND)(selector)
  );
  if (same) return `${prelude}{${inner}}`;
  const rules = splitByPart(selectors, inner).map(
    ([names, text]) => `${names.join(', ')} {${text}}`
  );
  return lead + rules.join('\n');
}

const part = (id: string) => new RegExp(`#${id}(?![\\w-])`, 'g');
/** 聚焦时的描边不对应：没写颜色，会变成一圈粗白边；我们的输入框有自己的聚焦样子 */
const INPUT = /#ai-chat-input(?![\w-]|:focus)/g;
const SEND = part('ai-send-button');
const has = (name: RegExp) => (selector: string) => selector.search(name) >= 0;
const PARTS: [RegExp, string][] = [
  [part('customized-answer-content'), '.bd-ai-msg'],
  [part('customized-question-content'), '.bd-user-msg'],
  [part('customized-answer-content-markdown'), '.markdown-body[data-role="assistant"]'],
  [part('customized-question-content-markdown'), '.markdown-body[data-role="user"]'],
  [part('customized-model-selector'), '.bd-model-selector'],
];

function convertSelector(selector: string): string {
  const named = PARTS.reduce((text, [name, ours]) => text.replace(name, ours), selector);
  return customTags(underDark(named));
}

/** 作者要的是「深色时才用」，条件挂到第一个元素上，伪元素必须留在最后 */
const DARK = /^(?:html|:root|body)?(?:\.dark|\[data-theme=["']?dark["']?\])\s+(?=[^\s>+~])/i;
function underDark(selector: string): string {
  const rest = selector.replace(DARK, '');
  if (rest === selector) return selector;
  const space = findOutside(rest, 0, ' \n\t>+~');
  const first = space < 0 ? rest : rest.slice(0, space);
  const pseudo = first.indexOf('::');
  const at = pseudo < 0 ? first.length : pseudo;
  return `${rest.slice(0, at)}:is(.dark *)${rest.slice(at)}`;
}

/** 引号、方括号、`:nth-child(odd)` 里的字不是标签名，整段跳过 */
const TAG_NAME =
  /"[^"]*"|'[^']*'|\[[^\]]*\]|:(?:nth-[\w-]+|lang|dir|state)\([^)]*\)|(^|[\s>+~(,])([a-z][\w-]*)/gi;

/** `:where` 不占优先级，换完和原来的标签选择器一样重 */
function customTags(selector: string): string {
  return selector.replace(TAG_NAME, (all: string, before: string | undefined, name?: string) =>
    name && !KNOWN_HTML_TAGS.has(name.toLowerCase())
      ? `${before}div:where([data-custom-tag="${name.toLowerCase()}"])`
      : all
  );
}

/** 风月按自己的按钮量的大小和位置，挪到我们的发送键上会错位；颜色、圆角、边框照用 */
const BOX_MODEL =
  /^\s*(?:(?:min-|max-)?(?:width|height)|position|top|right|bottom|left|padding|margin|display|line-height|flex)(?:-[\w-]+)?\s*:/i;
/** 风月的输入框就是 textarea 本身；我们外面还有一层圆角框，底色、边框、阴影要落在那层 */
const FRAME =
  /^\s*(?:background|border|outline|box-shadow|backdrop-filter|transition)(?:-[\w-]+)?\s*:/i;

/** 同一条规则里，输入框和发送键要按上面两条单独写，其余选择器照原样 */
function splitByPart(selectors: string[], body: string): [string[], string][] {
  const input = selectors.filter(has(INPUT));
  const send = selectors.filter(has(SEND));
  const others = selectors.filter((item) => !input.includes(item) && !send.includes(item));
  const only = (keep: (declaration: string) => boolean) =>
    declarations(body).filter(keep).join(';');
  const toField = (item: string) => item.replace(INPUT, '.bd-chat-input-box textarea');
  const toFrame = (item: string) => item.replace(INPUT, '.bd-chat-input-box');
  const framed = input.filter((item) => !item.includes('::'));
  const rules: [string[], string][] = [
    [others, body],
    [framed.map(toFrame), only((item) => FRAME.test(item))],
    [framed.map(toField), only((item) => !FRAME.test(item))],
    [input.filter((item) => item.includes('::')).map(toField), body],
    // 发送键里的图标不受影响，只有按钮本身不收大小
    [
      send.filter((item) => /button(?::[\w-]+)?$/.test(item)).map(toSend),
      only((item) => !BOX_MODEL.test(item)),
    ],
    [send.filter((item) => !/button(?::[\w-]+)?$/.test(item)).map(toSend), body],
  ];
  return rules.filter(([names, text]) => names.length > 0 && text.trim() !== '');
}

const toSend = (item: string) => item.replace(SEND, '.bd-send-btn');

function declarations(body: string): string[] {
  const list: string[] = [];
  for (let index = 0; index < body.length; ) {
    const stop = findOutside(body, index, ';');
    list.push(body.slice(index, stop < 0 ? undefined : stop));
    index = stop < 0 ? body.length : stop + 1;
  }
  return list;
}
