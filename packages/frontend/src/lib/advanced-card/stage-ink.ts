import { backgroundOf, contrast, luminance, parseColor, type Rgba } from './stage-color';

const LIGHT_INK = 'rgb(235 230 224)';
const DARK_INK = 'rgb(50 36 27)';
const MIN_CONTRAST = 3;
const BUBBLES = '.bd-ai-msg, .bd-user-msg';
/** 我们换过字色的元素，和它原来的 style */
const inked = new WeakMap<Element, string | null>();

/** 换字色之前的 style；没换过就是现在的 */
export const originalStyle = (element: Element): string | null =>
  inked.has(element) ? (inked.get(element) ?? null) : element.getAttribute('style');

function dropInk(element: Element): void {
  if (!inked.has(element)) return;
  const style = inked.get(element);
  if (style) element.setAttribute('style', style);
  else element.removeAttribute('style');
  inked.delete(element);
}

/** 字和它背后的颜色撞上了，返回背后的颜色；背景是照片的算不出来，当没撞上 */
function clash(element: Element): Rgba | null {
  const ink = parseColor(getComputedStyle(element).color);
  const back = backgroundOf(element)?.color;
  return ink && back && contrast(ink, back) < MIN_CONTRAST ? back : null;
}

/** 撞上了才换成看得清的那种 */
function inkOne(element: HTMLElement): void {
  const back = clash(element);
  if (!back) return;
  if (!inked.has(element)) inked.set(element, element.getAttribute('style'));
  element.style.color = luminance(back) < 0.18 ? LIGHT_INK : DARK_INK;
}

const sameColor = (a: string, b: string) => String(parseColor(a)) === String(parseColor(b));

/**
 * 气泡，和回复里字色跟着外面走的面板：作者只铺了底色、没写字色，就可能撞上（春水也会自动换）。
 * 作者自己写了字色的不算：有的就是要藏起来，点了才看得见。
 */
function* followers(root: Element): Generator<HTMLElement> {
  const bubble = root.closest<HTMLElement>(BUBBLES);
  if (bubble) {
    const style = getComputedStyle(bubble);
    const ours = sameColor(style.color, style.getPropertyValue('--bubble-ink').trim());
    if (ours || inked.has(bubble)) yield bubble;
  }
  for (const element of root.querySelectorAll<HTMLElement>('*')) {
    if (!element.parentElement || element.closest('svg') || !element.textContent?.trim()) continue;
    // 引用和链接的字色是我们给的，不是作者写的
    if (!inked.has(element) && !element.matches('blockquote, a')) {
      const style = getComputedStyle(element);
      const plain =
        style.backgroundImage === 'none' && parseColor(style.backgroundColor)?.[3] === 0;
      if (plain || style.color !== getComputedStyle(element.parentElement).color) continue;
    }
    yield element;
  }
}

/** 一段回复刚写进去或刚变了，配这一段的字色。写的过程中每次都会来，没有撞上的就什么也不动 */
export function inkReply(block: Element): void {
  const stage = block.closest('#advanced-chat');
  if (!stage) return;
  for (const element of followers(block)) {
    // 换过还撞着的是作者写死了颜色，再配也没用
    if (inked.has(element) || !clash(element)) continue;
    // 换了外层，里层跟着变，所以从头配一遍
    withoutTransitions(stage, () => {
      for (const follower of followers(block)) inkOne(follower);
    });
    return;
  }
}

/** 作者常给部件写颜色过渡，刚换过去读到的还是旧颜色；量颜色之前先停掉 */
export function withoutTransitions<T>(stage: Element, run: () => T): T {
  const still = stage.ownerDocument.createElement('style');
  const own = `#${stage.id}`.repeat(4);
  still.textContent = `${own},${own} *,${own} *::before,${own} *::after{transition:none!important}`;
  stage.ownerDocument.head.append(still);
  try {
    return run();
  } finally {
    // 先让新颜色落定，不然一恢复过渡又会从旧颜色慢慢变过来
    stage.getBoundingClientRect();
    still.remove();
  }
}

/**
 * 很多卡只写底色、不写字色，因为原平台只有一种明暗；我们有白天和夜间，字会和它的底色撞上，就看不见。
 * 从外到里：整页、气泡、气泡里的面板。看得清的一律不动。
 */
export function applyReadableInk(stage: Element): void {
  withoutTransitions(stage, () => {
    const page = stage.querySelector<HTMLElement>('.bd-immersive');
    if (!page) return;
    for (const element of [page, ...page.querySelectorAll('[style]')]) dropInk(element);
    inkOne(page);
    for (const bubble of page.querySelectorAll(BUBBLES))
      for (const element of followers(bubble)) inkOne(element);
  });
}
