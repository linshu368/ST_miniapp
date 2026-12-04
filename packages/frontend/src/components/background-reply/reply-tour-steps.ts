import type { ReplyTourEvent, ReplyTourStep as ContractStep } from '@miniapp/shared';

import {
  centerOf,
  sleep,
  visibleTarget,
  waitForPath,
  waitForTarget,
} from '@/lib/background-reply/tour-dom';
import type { ReplyTourStep } from '@/stores/background-reply-store';
import { readNovelsSection } from '@/components/novels/library-navigation';
import { isReaderPath } from './placement';

/** 气泡按钮的动作，由引导组件翻译成状态变化 */
export type TourAction = 'leave' | 'decline' | 'skip' | 'ok';

export interface TourBubble {
  title: string;
  text?: string;
  /** anchor：贴在锚点下方并指向它；top：页面上部；center：屏幕中间 */
  place: 'anchor' | 'top' | 'center';
  anchor?: { bottom: number; centerX: number };
  primary?: { label: string; action: TourAction };
  secondary: { label: string; action: TourAction };
}

export interface TourView {
  ring: { x: number; y: number; mode: 'idle' | 'hover' | 'press' } | null;
  bubble: TourBubble | null;
  /** 替用户点的过程中挡住其他点击 */
  blocking: boolean;
  /** 压暗时留亮的区域 */
  spot: { left: number; top: number; width: number; height: number } | null;
}

export const EMPTY_VIEW: TourView = { ring: null, bubble: null, blocking: false, spot: null };

export interface TourContext {
  signal: AbortSignal;
  show: (view: Partial<TourView>) => void;
  next: (step: ReplyTourStep) => void;
  end: (event: ReplyTourEvent, step: ReplyTourStep) => void;
  navigate: (href: string) => void;
  isReady: () => boolean;
}

export const BACK = '[data-reply-tour="back"]';
export const TAB_NOVELS = '[data-reply-tour="tab-novels"]';
export const NOVEL = '[data-reply-tour="novel"]';
export const NOVEL_READ = '[data-reply-tour="novel-read"]';
export const PILL = '[data-reply-pill]';

const SKIP = { label: '跳过', action: 'skip' } as const;

/** 上报用的步骤名：内部的 leave / waiting 归到相邻的公开步骤 */
export function contractStep(step: ReplyTourStep): ContractStep {
  if (step === 'leave') return 'propose';
  if (step === 'waiting') return 'handoff';
  return step;
}

/** 圆圈移到元素中心，停一下，按下去，再走元素自己的点击逻辑 */
async function press(ctx: TourContext, element: HTMLElement): Promise<void> {
  ctx.show({ ring: { ...centerOf(element), mode: 'idle' } });
  await sleep(800, ctx.signal);
  ctx.show({ ring: { ...centerOf(element), mode: 'press' } });
  await sleep(350, ctx.signal);
  element.click();
}

async function propose(ctx: TourContext) {
  const back = await waitForTarget(BACK, 3_000, ctx.signal);
  if (!back) return ctx.end('aborted', 'propose');
  const rect = back.getBoundingClientRect();
  ctx.show({
    ring: { ...centerOf(back), mode: 'hover' },
    blocking: false,
    bubble: {
      place: 'anchor',
      anchor: { bottom: rect.bottom, centerX: rect.left + rect.width / 2 },
      title: '回复要等一会儿，可以先出去逛逛',
      text: '回复在后台接着写，出去不会断',
      secondary: { label: '继续等', action: 'decline' },
      primary: { label: '出去逛逛', action: 'leave' },
    },
  });
}

async function leave(ctx: TourContext) {
  const back = visibleTarget(BACK);
  if (!back) return ctx.end('aborted', 'propose');
  ctx.show({ blocking: true, bubble: null });
  await press(ctx, back);
  const left = await waitForPath((path) => !path.startsWith('/chat/'), 4_000, ctx.signal);
  if (!left) return ctx.end('aborted', 'propose');
  ctx.next('pill');
}

async function pill(ctx: TourContext) {
  ctx.show({
    ring: null,
    blocking: true,
    bubble: {
      place: 'top',
      title: '下面这个在跳的，就是你的回复',
      text: '它会一直跟着你',
      secondary: SKIP,
    },
  });
  await waitForTarget(PILL, 3_000, ctx.signal);
  await sleep(1_800, ctx.signal);
  ctx.next('novels');
}

async function novels(ctx: TourContext) {
  ctx.show({
    blocking: true,
    bubble: { place: 'top', title: '去看会儿小说', text: '挑一本，点开就能读', secondary: SKIP },
  });
  if (window.location.pathname !== '/novels') {
    // 底栏「小说」会回到上次停的那边；上次在影像时点它到不了书单，直接去小说页
    const tab =
      readNovelsSection() === 'novels' ? await waitForTarget(TAB_NOVELS, 3_000, ctx.signal) : null;
    // 有的返回页没有底栏：直接去小说页，路径照样教到
    if (tab) await press(ctx, tab);
    else ctx.navigate('/novels');
    const arrived = await waitForPath((path) => path === '/novels', 6_000, ctx.signal);
    if (!arrived) return ctx.end('aborted', 'novels');
  }
  ctx.next('book');
}

async function book(ctx: TourContext) {
  // 列表可能还在加载，或者停在上次的滚动位置
  const row = await waitForTarget(NOVEL, 8_000, ctx.signal, true);
  if (!row) return ctx.end('aborted', 'book');
  await press(ctx, row);
  const read = await waitForTarget(NOVEL_READ, 6_000, ctx.signal);
  if (!read) return ctx.end('aborted', 'book');
  ctx.next('read');
}

async function read(ctx: TourContext) {
  // 等详情面板滑到位再量位置
  await sleep(450, ctx.signal);
  const button = visibleTarget(NOVEL_READ);
  if (!button) return ctx.end('aborted', 'read');
  await press(ctx, button);
  const arrived = await waitForPath(isReaderPath, 8_000, ctx.signal);
  if (!arrived) return ctx.end('aborted', 'read');
  ctx.next('handoff');
}

async function handoff(ctx: TourContext) {
  if (ctx.isReady()) return ctx.next('green');
  ctx.show({
    ring: null,
    blocking: false,
    bubble: {
      place: 'top',
      title: '先看着',
      text: '回复写好了，下面的小胶囊会变绿',
      secondary: SKIP,
      primary: { label: '好的', action: 'ok' },
    },
  });
}

async function waiting(ctx: TourContext) {
  ctx.show({ ring: null, bubble: null, blocking: false, spot: null });
}

async function green(ctx: TourContext) {
  const target = await waitForTarget(PILL, 3_000, ctx.signal);
  if (!target) return ctx.end('aborted', 'green');
  const rect = target.getBoundingClientRect();
  ctx.show({
    ring: null,
    blocking: true,
    spot: {
      left: rect.left - 7,
      top: rect.top - 7,
      width: rect.width + 14,
      height: rect.height + 14,
    },
    bubble: {
      place: 'center',
      title: '写好了，点下面的绿点回到对话',
      text: '以后回复慢的时候，随时可以出来逛',
      secondary: SKIP,
    },
  });
}

export const TOUR_SCRIPTS: Record<ReplyTourStep, (ctx: TourContext) => Promise<void>> = {
  propose,
  leave,
  pill,
  novels,
  book,
  read,
  handoff,
  waiting,
  green,
};
