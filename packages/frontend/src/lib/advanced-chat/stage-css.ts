import { closingBrace, findOutside } from '@miniapp/shared';
import { scopeAdvancedCss } from './scope-css';

const STAGE = '#advanced-chat';
const PAGE = `${STAGE} .bd-immersive`;

/**
 * 整张卡的样式管到哪里，照春水实测的来：
 *   - `button`、`textarea`、`.x` 这类一般写法只管中间的内容区。作者是给面板写的，管到顶栏和输入栏会把我们的按钮撑变形；
 *   - 点名部件的（`.bd-topbar`、`.bd-chat-input-wrap` 等）才改得到顶栏和输入栏；
 *   - `body` 的底色垫在背景图下面、同时给角色气泡用，不能铺在最上面，否则作者配的背景图就看不见了。
 */
export const scopeStageCss = (css: string, remPx?: number): string =>
  scopeAdvancedCss(css, {
    remPx,
    scope: STAGE,
    stage: { area: `${STAGE} .bd-content-area`, page: PAGE, pageRule },
  });

/** 我们自己的界面也用这些名字，作者改了只管内容区；别的变量整页都能用 */
const PALETTE =
  /^--(?:background|foreground|card|popover|primary|secondary|muted|accent|destructive|border|input|ring|radius)(?:-foreground|-fill)?$/i;
const PLAIN_COLOR =
  /^(?!(?:none|transparent|inherit|initial|unset|revert|currentcolor)$)(?:#[\da-f]{3,8}|(?:rgb|hsl|hwb|lab|lch|oklab|oklch)a?\([^()]*\)|[a-z]+)$/i;
/** 固定用浅色的气泡不跟着整页走，见 bubble-style.ts */
const BUBBLE = '.bd-content-area .bd-ai-msg:not(.advanced-day-bubble)';

/** 边距、字号、滚动这些不收（春水同样）：作者写的是独立网页的 body，套到对话页会错位 */
function pageRule(body: string): string {
  const all = declarations(body);
  const only = (test: (name: string) => boolean) =>
    all
      .filter(([name]) => test(name))
      .map(([name, value]) => `${name}:${value};`)
      .join('');
  const rule = (selector: string, text: string) => (text ? [`${selector} {${text}}`] : []);
  const last = (test: RegExp, valid: RegExp) =>
    all
      .filter(([name]) => test.test(name))
      .map(([, value]) => value.replace(/\s*!important\s*$/i, '').trim())
      .filter((value) => valid.test(value))
      .at(-1);
  const back = last(/^background(?:-color)?$/i, PLAIN_COLOR);
  const ink = last(/^color$/i, /./);
  return [
    ...rule(
      STAGE,
      only((name) => name.startsWith('--') && !PALETTE.test(name))
    ),
    ...rule(
      PAGE,
      only(
        (name) => PALETTE.test(name) || /^(?:background(?:-[\w-]+)?|color|font-family)$/i.test(name)
      )
    ),
    // 只写了一样的不带进气泡：另一样还是我们的颜色，凑在一起可能看不清
    ...(back && ink ? bubbleRules(back, ink) : []),
  ].join('\n');
}

/** 不带 id：比默认样式优先，又让作者自己写的气泡样式盖得过 */
function bubbleRules(back: string, ink: string): string[] {
  const shade = (share: number) => `color-mix(in srgb, currentColor ${share}%, transparent)`;
  return [
    `${BUBBLE} {background-color:${back};color:${ink}}`,
    // 这几样自带跟着昼夜走的底色和字色，气泡换了颜色就会撞上
    `${BUBBLE} .chat-prose :is(details, pre, code) {background-color:transparent;background-color:${shade(8)}}`,
    `${BUBBLE} .chat-prose pre code {background-color:transparent}`,
    `${BUBBLE} .chat-prose :is(details, blockquote, hr, th, td) {border-color:currentColor;border-color:${shade(25)}}`,
    `${BUBBLE} .chat-prose :is(blockquote, a) {color:inherit}`,
  ];
}

function declarations(body: string): [name: string, value: string][] {
  const list: [string, string][] = [];
  const text = body.replace(/\/\*[\s\S]*?\*\//g, ' ');
  for (let index = 0; index < text.length; ) {
    const stop = findOutside(text, index, '{;');
    const end = stop < 0 ? text.length : stop;
    if (text[end] === '{') {
      index = closingBrace(text, end) + 1;
      continue;
    }
    const part = text.slice(index, end);
    const colon = part.indexOf(':');
    if (colon > 0) list.push([part.slice(0, colon).trim(), part.slice(colon + 1).trim()]);
    index = end + 1;
  }
  return list;
}
