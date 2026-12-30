import {
  applyReadableInk,
  backgroundOf,
  contrast,
  over,
  parseColor,
  type Rgba,
} from './stage-color';

/**
 * 量一遍对话页画面：白天和夜间各看一次字看不看得清，再看有没有横向撑破、按钮被盖住。
 * 作者只看得到自己手机当下那一种，另一种要替作者看。
 */
export interface StageIssue {
  /** 同一处问题前后一致，用来排除改之前就有的 */
  key: string;
  kind: 'day' | 'night' | 'overflow' | 'covered';
  /** 说给模型听的，带选择器和量到的颜色 */
  text: string;
}

const MODES = [
  ['day', '白天'],
  ['night', '夜间'],
] as const;
/** 先写的先认，里层的部件排前面 */
const PARTS = [
  '.bd-model-selector',
  '.bd-msg-actions',
  '.bd-user-actions',
  '.bd-send-btn',
  '.bd-chat-input-box',
  '.bd-chat-input-wrap',
  '.bd-topbar',
  '.bd-ai-msg',
  '.bd-user-msg',
];
const CONTROLS = '.bd-topbar button, .bd-chat-input-wrap textarea, .bd-chat-input-wrap button';
const MIN_TEXT = 3;
/** 图标和输入框里的提示字本来就淡一些 */
const MIN_FAINT = 2.2;

function describe(element: Element): string {
  const part = PARTS.find((selector) => element.closest(selector)) ?? 'body';
  // 作者写在回复里的标签要说清是哪一个；我们自己的部件说到部件名就够
  const written = element.closest('.chat-prose');
  if (!written || written === element) return part;
  const classes = [...element.classList].filter((name) => /^[\w-]+$/.test(name)).slice(0, 3);
  return `${part} 里的 ${[element.tagName.toLowerCase(), ...classes].join('.')}`;
}

function visible(element: Element): boolean {
  const { width, height } = element.getBoundingClientRect();
  return width > 0 && height > 0 && getComputedStyle(element).visibility === 'visible';
}

function opacityOf(element: Element, stage: Element): number {
  let opacity = 1;
  for (let node: Element | null = element; node && node !== stage; node = node.parentElement)
    opacity *= Number(getComputedStyle(node).opacity);
  return opacity;
}

const rgbText = (color: Rgba) => `rgb(${color.slice(0, 3).map(Math.round).join(', ')})`;

/** 每一处要看的字：普通文字、只有图标的按钮、输入框里打的字和提示字 */
function* inks(
  stage: Element
): Generator<{ element: Element; color: string; faint: boolean; what: string }> {
  const walker = document.createTreeWalker(stage, NodeFilter.SHOW_TEXT);
  const done = new Set<Element>();
  while (walker.nextNode()) {
    const element = walker.currentNode.parentElement;
    if (!element || done.has(element) || !walker.currentNode.textContent?.trim()) continue;
    done.add(element);
    if (element.closest('style, script, textarea')) continue;
    const style = getComputedStyle(element);
    // 渐变字：字色是透明的，颜色在背景里
    if (style.backgroundClip === 'text' || style.webkitBackgroundClip === 'text') continue;
    yield { element, color: style.webkitTextFillColor || style.color, faint: false, what: '字' };
  }
  for (const element of stage.querySelectorAll('button svg'))
    yield { element, color: getComputedStyle(element).color, faint: true, what: '图标' };
  for (const element of stage.querySelectorAll('textarea')) {
    yield { element, color: getComputedStyle(element).color, faint: false, what: '输入的字' };
    const { color } = getComputedStyle(element, '::placeholder');
    yield { element, color, faint: true, what: '提示字' };
  }
}

function contrastIssues(stage: Element, [mode, name]: (typeof MODES)[number]): StageIssue[] {
  const found = new Map<string, StageIssue & { ratio: number }>();
  for (const { element, color, faint, what } of inks(stage)) {
    if (!visible(element)) continue;
    const ink = parseColor(color);
    const under = ink && backgroundOf(element);
    if (!ink || !under) continue;
    const back = under.color;
    const opacity = opacityOf(element, stage);
    // 完全透明的是还没轮到出现的东西，比如「已复制」
    if (opacity < 0.05) continue;
    const shown = over([ink[0], ink[1], ink[2], ink[3] * opacity], back);
    const ratio = contrast(shown, back);
    if (ratio >= (faint ? MIN_FAINT : MIN_TEXT)) continue;
    const where = describe(element);
    const key = `${mode} ${where} ${what}`;
    if ((found.get(key)?.ratio ?? Infinity) <= ratio) continue;
    // 只说颜色模型会改错地方：字淡可能是自带的透明度，底色可能是里层元素自己的
    const faded = opacity < 0.95 ? `（自带 ${opacity.toFixed(1)} 透明度）` : '';
    const from = describe(under.owner);
    const text = `${name}：${where} 的${what}看不清，看到的颜色 ${rgbText(shown)}${faded}，底色 ${rgbText(back)}${from === where ? '' : `来自 ${from}`}，对比 ${ratio.toFixed(1)}，至少要 4.5`;
    found.set(key, { key, kind: mode, text, ratio });
  }
  return [...found.values()]
    .sort((a, b) => a.ratio - b.ratio)
    .map(({ key, kind, text }) => ({ key, kind, text }));
}

function layoutIssues(stage: Element): StageIssue[] {
  const issues: StageIssue[] = [];
  const add = (kind: 'overflow' | 'covered', key: string, text: string) => {
    if (!issues.some((issue) => issue.key === `${kind} ${key}`))
      issues.push({ key: `${kind} ${key}`, kind, text });
  };
  const list = stage.querySelector('.chat-scroll-area');
  if (list && list.scrollWidth > list.clientWidth + 1)
    add(
      'overflow',
      'list',
      `消息区比屏幕宽 ${list.scrollWidth - list.clientWidth} 像素，会左右滑动`
    );
  const frame = stage.getBoundingClientRect();
  for (const part of PARTS)
    for (const element of stage.querySelectorAll(part)) {
      const { left, right, width } = element.getBoundingClientRect();
      if (width && (right > frame.right + 2 || left < frame.left - 2))
        add('overflow', part, `${part} 超出了屏幕左右边缘`);
    }
  for (const control of stage.querySelectorAll(CONTROLS)) {
    if (!visible(control)) continue;
    const { left, top, width, height } = control.getBoundingClientRect();
    const top1 = stage.ownerDocument
      .elementsFromPoint(left + width / 2, top + height / 2)
      .find((element) => stage.contains(element));
    if (top1 && !control.contains(top1) && !top1.closest('button')) {
      const where = describe(control);
      add('covered', where, `${where} 被别的东西盖住，点不到（装饰层要加 pointer-events: none）`);
    }
  }
  return issues;
}

/** 两种昼夜在同一帧里量完再切回来，屏幕上不会闪。 */
export function inspectStage(stage: Element): StageIssue[] {
  // 电脑上画面在内嵌的手机窗口里，要量的是那个窗口
  const page = stage.ownerDocument;
  const root = page.documentElement;
  const night = root.classList.contains('dark');
  // 页面自己要等下一拍才配字色，这里当场配好，量到的才是玩家看到的
  const show = (dark: boolean) => {
    root.classList.toggle('dark', dark);
    // 内嵌窗口里的元素不是这个窗口的 HTMLElement，不能用 instanceof 判断
    applyReadableInk(stage as HTMLElement);
  };
  // 开着过渡动画时，刚切过去读到的还是原来的颜色
  const still = page.createElement('style');
  still.textContent = '*,*::before,*::after{transition:none!important}';
  page.head.append(still);
  try {
    return [
      ...layoutIssues(stage),
      ...MODES.flatMap((mode) => {
        show(mode[0] === 'night');
        return contrastIssues(stage, mode);
      }),
    ];
  } finally {
    show(night);
    void getComputedStyle(root).color;
    still.remove();
  }
}
