'use client';

import createDOMPurify, { type Config as SanitizeConfig, type DOMPurify } from 'dompurify';
import { Converter } from 'showdown';
import { CHUNSHUI_REM_PX, remToPx, scopeAdvancedCss } from './scope-css';

/**
 * 气泡里的正文和 HTML 片段：排版 → 整理 → 过滤，过滤永远是最后一步。
 * 脚本、子窗口、表单都不放行；作者的 class、style、details、svg、图片、音视频原样保留。
 */
const converter = new Converter({
  simpleLineBreaks: true,
  strikethrough: true,
  literalMidWordUnderscores: true,
  tables: true,
  ghCodeBlocks: true,
  simplifiedAutoLink: false,
  noHeaderId: true,
});

/** 去掉标签、留下里面的字（春水实测）；脚本和子窗口连内容一起删，是 DOMPurify 的默认行为 */
const UNWRAPPED_TAGS =
  'form select option optgroup textarea font center ruby rt rp kbd canvas'.split(' ');
/** 春水也换成 div 的浏览器自带标签；进度条的数值留在 data- 上 */
const BOXED_TAGS = new Set('marquee progress meter dialog math'.split(' '));
const FORBID_TAGS = ['style', 'link', 'meta', 'base', 'object', 'embed', ...UNWRAPPED_TAGS];
const SANITIZE_OPTIONS: SanitizeConfig = {
  FORBID_TAGS,
  FORBID_ATTR: ['srcset', 'ping', 'formaction', 'popovertarget', 'commandfor'],
  ADD_ATTR: ['target', 'open', 'name', 'controls', 'loop', 'muted', 'autoplay', 'playsinline'],
  // id、name 全部加了前缀，盖不住页面自己的变量
  SANITIZE_DOM: false,
};

/** 风月的卡靠 `<font color>` 给对白上色，要留着 */
const KEEP_FONT_OPTIONS: SanitizeConfig = {
  ...SANITIZE_OPTIONS,
  FORBID_TAGS: FORBID_TAGS.filter((tag) => tag !== 'font'),
};

/** 作者的字可能写在这些容器里，里面的 **加粗**、换行、列表也要排版 */
const TEXT_CONTAINERS = new Set(
  'div section article main aside header footer details td th li blockquote figcaption body'.split(
    ' '
  )
);
const INLINE_TAGS = new Set(
  'a abbr b bdi bdo br cite code data del dfn em i img input ins label mark q s samp small span strong sub sup svg time u var wbr button'.split(
    ' '
  )
);
const MARKDOWN_HINT = /[*_~`#>|]|^\s*(?:[-+]|\d+\.)\s|\n/m;

let purifier: DOMPurify | null = null;
let currentPrefix = '';
let currentRemPx: number | undefined;

function getPurifier(): DOMPurify {
  if (purifier) return purifier;
  purifier = createDOMPurify(window);
  purifier.addHook('uponSanitizeElement', (node) => {
    if (!(node instanceof Element) || node.tagName !== 'INPUT') return;
    if (!/^(?:checkbox|radio|text)$/i.test(node.getAttribute('type') ?? '')) node.remove();
  });
  purifier.addHook('afterSanitizeAttributes', (node) => {
    for (const key of ['id', 'name', 'for', 'aria-labelledby', 'aria-describedby']) {
      const value = node.getAttribute(key)?.trim();
      if (value) node.setAttribute(key, currentPrefix + value);
    }
    for (const { name, value } of [...node.attributes]) {
      if (/url\(\s*['"]?#/i.test(value))
        node.setAttribute(name, value.replace(/(url\(\s*['"]?#)/gi, `$1${currentPrefix}`));
    }
    const style = node.getAttribute('style');
    if (style?.includes('rem')) node.setAttribute('style', remToPx(style, currentRemPx));
    for (const key of ['href', 'xlink:href']) {
      const href = node.getAttribute(key);
      if (href?.startsWith('#')) node.setAttribute(key, `#${currentPrefix}${href.slice(1)}`);
    }
    if (node.tagName === 'A' && !node.getAttribute('href')?.startsWith('#')) {
      node.setAttribute('target', '_blank');
      node.setAttribute('rel', 'noopener noreferrer');
    }
    if (/^(?:IMG|VIDEO|AUDIO)$/.test(node.tagName)) {
      node.setAttribute('referrerpolicy', 'no-referrer');
      if (node.tagName === 'IMG') node.setAttribute('loading', 'lazy');
      if (node.tagName === 'VIDEO') node.setAttribute('playsinline', '');
    }
  });
  return purifier;
}

/** 解析用的文档不联网、不跑脚本，图片也不会在这里提前加载 */
const parse = (html: string) => new DOMParser().parseFromString(`<body>${html}`, 'text/html');

function markdownToHtml(text: string): string {
  return (
    converter
      .makeHtml(text)
      // `#`、`##` 降成 h3、h4，作者的 CSS 是照春水这样写的
      .replace(
        /<(\/?)h([12])(?=[\s>])/g,
        (_, slash: string, level: string) => `<${slash}h${Number(level) + 2}`
      )
      // showdown 放过了 `</自定义>` 这种结束标签，浏览器会把它吃掉
      .replace(/<(\/?)(?=[^a-z/!])/gi, '&lt;$1')
  );
}

/** 作者自造的标签（<status>、<my-panel> 之类）换成 div，留下名字，里面照常排版 */
function replaceUnknownTags(document: Document): void {
  for (const node of [...document.body.querySelectorAll('*')]) {
    const isCustom = node instanceof HTMLUnknownElement || /^[^:]+-/.test(node.localName);
    if ((isCustom && node instanceof HTMLElement) || BOXED_TAGS.has(node.localName))
      rename(document, node);
  }
}

function rename(document: Document, node: Element): void {
  const box = document.createElement('div');
  box.setAttribute('data-custom-tag', node.localName);
  for (const attribute of [...node.attributes]) {
    if (/^(?:value|min|max)$/.test(attribute.name))
      box.setAttribute(`data-${attribute.name}`, attribute.value);
    // 模型会写出 `<status "平静">` 这种属性，setAttribute 遇到不合法的名字会报错
    else box.setAttributeNode(node.removeAttributeNode(attribute));
  }
  box.append(...node.childNodes);
  node.replaceWith(box);
}

/** 块里连续的文字和行内标签当成一段来排版；只有一段时不多包一层 <p>，和春水一样 */
function formatText(container: Element, keepFont: boolean): void {
  let run: ChildNode[] = [];
  const flush = () => {
    const nodes = run;
    run = [];
    if (!nodes.length) return;
    const box = container.ownerDocument.createElement('div');
    nodes[0]!.before(box);
    box.append(...nodes);
    const text = box.innerHTML.replace(/^[ \t]+/gm, '').trim();
    if (!text || !MARKDOWN_HINT.test(text)) {
      box.replaceWith(...box.childNodes);
      return;
    }
    // 从 innerHTML 读出来的引用符号是转义过的
    const html = markdownToHtml(text.replace(/^&gt;/gm, '>'));
    const parsed = parse(html).body;
    const paragraphs = [...parsed.children].filter((node) => node.tagName === 'P');
    if (paragraphs.length === 1) paragraphs[0]!.replaceWith(...paragraphs[0]!.childNodes);
    box.replaceWith(...parsed.childNodes);
  };
  for (const node of [...container.childNodes]) {
    const tag = node.nodeType === 1 ? (node as Element).tagName.toLowerCase() : '';
    const isInline = node.nodeType === 3 || INLINE_TAGS.has(tag) || (keepFont && tag === 'font');
    if (isInline) run.push(node);
    else flush();
  }
  flush();
}

/** 风月的样式给面板里的「块」留边距，模型却常把字直接写在 `<details>` 里，会贴着边框：包一层 div */
function boxPanelText(panel: Element): void {
  let box: HTMLElement | null = null;
  for (const node of [...panel.childNodes]) {
    const tag = node.nodeType === 1 ? (node as Element).tagName.toLowerCase() : '';
    const loose = node.nodeType === 3 || INLINE_TAGS.has(tag) || tag === 'font';
    if (!loose) box = null;
    else if (box) box.append(node);
    else if (node.textContent?.trim()) {
      box = panel.ownerDocument.createElement('div');
      node.before(box);
      box.append(node);
    }
  }
}

export interface AdvancedSegmentHtml {
  html: string;
  /** 这一段自带的 <style>，已限定在本条消息里 */
  css: string;
}

export function renderAdvancedSegment(
  segment: { kind: 'text' | 'html'; source: string },
  message: { idPrefix: string; scope: string; keepFont?: boolean }
): AdvancedSegmentHtml {
  if (typeof window === 'undefined') return { html: '', css: '' };
  const keepFont = message.keepFont === true;
  const escaped = segment.source.replace(/<(\/?)(?=[^a-z/!])/gi, '&lt;$1');
  const document = parse(segment.kind === 'text' ? markdownToHtml(segment.source) : escaped);
  const styles: string[] = [];
  for (const style of [...document.querySelectorAll('style')]) {
    styles.push(style.textContent ?? '');
    style.remove();
  }
  replaceUnknownTags(document);
  if (segment.kind === 'html') {
    const containers = [document.body, ...document.body.querySelectorAll('*')].filter(
      (node) => TEXT_CONTAINERS.has(node.localName) && !node.closest('pre, code, svg, button')
    );
    for (const container of containers) formatText(container, keepFont);
  }
  if (keepFont) for (const panel of document.querySelectorAll('details')) boxPanelText(panel);
  for (const table of [...document.querySelectorAll('table')]) wrapTable(document, table);
  currentPrefix = message.idPrefix;
  // 风月自己的 1rem 是多少还不知道，先跟着我们的页面走
  currentRemPx = keepFont ? undefined : CHUNSHUI_REM_PX;
  return {
    html: getPurifier().sanitize(
      document.body.innerHTML,
      keepFont ? KEEP_FONT_OPTIONS : SANITIZE_OPTIONS
    ),
    css: scopeAdvancedCss(styles.join('\n'), { ...message, remPx: currentRemPx }),
  };
}

/** 宽表格在自己里面横向滚，不把整页撑宽 */
function wrapTable(document: Document, table: Element): void {
  if (table.parentElement?.closest('table')) return;
  const box = document.createElement('div');
  box.className = 'advanced-table-scroll';
  table.replaceWith(box);
  box.append(table);
}
