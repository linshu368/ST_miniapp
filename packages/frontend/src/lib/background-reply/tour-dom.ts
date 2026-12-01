/**
 * 一次性引导替用户点页面时用的 DOM 小工具：只认看得见的元素，等待都有上限，并且可以被中止。
 * 等不到就返回 null / false，由引导自己安静结束，不卡住页面。
 */

const POLL_MS = 120;

export class TourAborted extends Error {
  constructor() {
    super('reply tour aborted');
    this.name = 'TourAborted';
  }
}

export function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(new TourAborted());
    const timer = window.setTimeout(resolve, ms);
    signal.addEventListener(
      'abort',
      () => {
        window.clearTimeout(timer);
        reject(new TourAborted());
      },
      { once: true }
    );
  });
}

function isVisible(element: HTMLElement): boolean {
  const rect = element.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0 && rect.bottom > 0 && rect.top < window.innerHeight;
}

export function visibleTarget(selector: string): HTMLElement | null {
  for (const element of document.querySelectorAll<HTMLElement>(selector)) {
    if (isVisible(element)) return element;
  }
  return null;
}

/** 等一个看得见的元素；scroll=true 时元素在但不在视野里，滚过去一次 */
export async function waitForTarget(
  selector: string,
  timeoutMs: number,
  signal: AbortSignal,
  scroll = false
): Promise<HTMLElement | null> {
  const deadline = performance.now() + timeoutMs;
  let scrolled = false;
  while (performance.now() < deadline) {
    const element = visibleTarget(selector);
    if (element) return element;
    const hidden = scroll && !scrolled ? document.querySelector<HTMLElement>(selector) : null;
    if (hidden) {
      hidden.scrollIntoView({ block: 'center' });
      scrolled = true;
    }
    await sleep(POLL_MS, signal);
  }
  return null;
}

export async function waitForPath(
  accept: (pathname: string) => boolean,
  timeoutMs: number,
  signal: AbortSignal
): Promise<boolean> {
  const deadline = performance.now() + timeoutMs;
  while (performance.now() < deadline) {
    if (accept(window.location.pathname)) return true;
    await sleep(POLL_MS, signal);
  }
  return accept(window.location.pathname);
}

export function centerOf(element: HTMLElement): { x: number; y: number } {
  const rect = element.getBoundingClientRect();
  return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
}
