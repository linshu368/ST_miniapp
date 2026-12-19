import type { ChatMessage } from '@miniapp/shared';
import { createEdgeStepper, type EdgeStepper } from './chat-scroll-rail-edge';
import {
  RAIL_SLOTS,
  railSlotState,
  railWindowStart,
  turnAt,
  turnPreview,
} from './chat-scroll-rail-model';

const GAP = 11; // 标记间距
const EDGE = 72; // 标记两头外面还能接着拖的区域
const CANCEL_PX = 96; // 手指离左边缘超过这么远：松手不跳
const HIDE_MS = 1_100;
const NEAR_BOTTOM_PX = 120; // 和「回到最新」同一个阈值；贴着底部（含流式自动跟随）不出现
const MIN_TURNS = 4;
const FLASH_MS = 900;

export interface RailElements {
  rail: HTMLElement;
  marks: HTMLElement;
  cap: HTMLElement;
  hit: HTMLElement;
  peek: HTMLElement;
  peekUser: HTMLElement;
  peekNo: HTMLElement;
  peekReply: HTMLElement;
}

export interface RailHost {
  scroller: HTMLElement;
  content: HTMLElement;
  messages: () => readonly ChatMessage[];
  hasMore: () => boolean;
  /** 还有更早且没在加载 */
  canLoadEarlier: () => boolean;
  loadEarlier: () => void;
  haptic: () => void;
  /** 进度条出现/收起：TG 里拖动期间要让出竖向下滑手势 */
  onVisible: (visible: boolean) => void;
  /** 虚拟滚动模式下的轮次偏移与跳转能力；提供时跳过 querySelectorAll('[data-chat-turn]')。 */
  virtualTurns?: {
    getMetrics: () => { turns: number[]; tops: number[] };
    jumpToTurn: (turnIndex: number) => void;
  };
}

export interface RailController {
  markDirty: () => void;
  setDisabled: (disabled: boolean) => void;
  earlierLoaded: () => void;
  earlierSettled: () => void;
  destroy: () => void;
}

interface Rail {
  host: RailHost;
  el: RailElements;
  slotEls: HTMLElement[];
  edge: EdgeStepper;
  reduceMotion: boolean;
  /** 各轮锚点与位置：只在内容尺寸变了之后、真正要用时量一次 */
  anchors: HTMLElement[];
  tops: number[];
  turns: number[];
  dirty: boolean;
  slots: number;
  /** 窗口第一格对应的已加载下标 */
  start: number;
  cur: number;
  /** -1：更早；-2：没选 */
  sel: number;
  visible: boolean;
  disabled: boolean;
  scrubbing: boolean;
  canceled: boolean;
  hideTimer: number;
  raf: number;
  railTop: number;
  lastY: number;
  wrapTop: number;
  wrapHeight: number;
  scrollerLeft: number;
  pendingEarlier: number | null;
}

const loaded = (r: Rail) => r.turns.length;
/** 轮数太少不值得出现；但还有更早没加载时照样出现，好从「更早」往前翻。 */
const worthShowing = (r: Rail) => loaded(r) >= MIN_TURNS || (loaded(r) > 0 && r.host.hasMore());

function layoutSlots(r: Rail) {
  const next = Math.min(RAIL_SLOTS, loaded(r));
  if (next === r.slots) return;
  r.slots = next;
  r.slotEls.forEach((slot, i) => {
    slot.style.display = i < next ? '' : 'none';
    slot.style.transform = `translateY(${i * GAP}px)`;
  });
  const height = Math.max(0, (next - 1) * GAP);
  r.el.rail.style.height = `${height}px`;
  r.el.hit.style.top = `calc(50% - ${height / 2 + EDGE}px)`;
  r.el.hit.style.height = `${height + EDGE * 2}px`;
}

function measure(r: Rail) {
  if (r.host.virtualTurns) {
    const { turns, tops } = r.host.virtualTurns.getMetrics();
    r.anchors = [];
    r.turns = turns;
    r.tops = tops;
    r.dirty = false;
    layoutSlots(r);
    return;
  }
  const { scroller, content } = r.host;
  r.anchors = Array.from(content.querySelectorAll<HTMLElement>('[data-chat-turn]'));
  const base = scroller.getBoundingClientRect().top - scroller.scrollTop;
  r.tops = r.anchors.map((anchor) => anchor.getBoundingClientRect().top - base);
  r.turns = r.anchors.map((anchor) => Number(anchor.dataset.chatTurn));
  r.dirty = false;
  layoutSlots(r);
}

function ensureMeasured(r: Rail) {
  if (r.dirty || (!r.host.virtualTurns && r.anchors[0] && !r.anchors[0].isConnected)) measure(r);
}

function currentLocal(r: Rail): number {
  const { scroller } = r.host;
  if (scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 4) return loaded(r) - 1;
  return turnAt(r.tops, scroller.scrollTop + 24);
}

function paint(r: Rail, selected: number) {
  for (let i = 0; i < r.slots; i++) {
    const state = railSlotState(i, r.slots, r.start, loaded(r), selected);
    const name = state ? `chat-rail-mk ${state}` : 'chat-rail-mk';
    if (r.slotEls[i]!.className !== name) r.slotEls[i]!.className = name;
  }
  r.el.cap.classList.toggle('show', r.host.hasMore() && r.start === 0);
  r.el.cap.classList.toggle('act', selected === -1);
}

function settle(r: Rail, k: number) {
  r.cur = k;
  r.start = railWindowStart(k, loaded(r));
  paint(r, k);
}

function hide(r: Rail) {
  window.clearTimeout(r.hideTimer);
  if (!r.visible) return;
  r.visible = false;
  r.el.rail.classList.remove('on');
  r.el.hit.classList.remove('on');
  r.host.onVisible(false);
}

function show(r: Rail) {
  if (!r.visible) {
    r.visible = true;
    r.el.rail.classList.add('on');
    r.el.hit.classList.add('on');
    r.host.onVisible(true);
  }
  window.clearTimeout(r.hideTimer);
  r.hideTimer = window.setTimeout(() => {
    if (!r.scrubbing) hide(r);
  }, HIDE_MS);
}

/** 滚动帧：只读 scrollTop，在量好的位置里二分，再切 class。 */
function sync(r: Rail) {
  r.raf = 0;
  if (r.scrubbing || r.disabled) return;
  const { scroller } = r.host;
  const distance = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight;
  if (!r.visible && distance < NEAR_BOTTOM_PX) return;
  ensureMeasured(r);
  if (!worthShowing(r)) return hide(r);
  const k = currentLocal(r);
  if (k !== r.cur) settle(r, k);
  show(r);
}

function flashUserBubble(bubble: HTMLElement) {
  bubble.classList.remove('chat-turn-flash');
  void bubble.offsetWidth;
  bubble.classList.add('chat-turn-flash');
  window.setTimeout(() => bubble.classList.remove('chat-turn-flash'), FLASH_MS);
}

/** 这一轮的范围是锚点之后、下一个锚点之前；开场那轮没有用户气泡，不描边。 */
function flash(r: Rail, k: number) {
  if (r.reduceMotion) return;
  if (r.host.virtualTurns) {
    const turn = r.turns[k];
    if (turn === undefined || turn <= 0) return;
    window.requestAnimationFrame(() => {
      const anchor = r.host.content.querySelector<HTMLElement>(`[data-chat-turn="${turn}"]`);
      const bubble =
        anchor?.parentElement?.querySelector<HTMLElement>('[data-user-text]')?.parentElement;
      if (bubble) flashUserBubble(bubble);
    });
    return;
  }
  for (let node = r.anchors[k]?.nextElementSibling; node; node = node.nextElementSibling) {
    if (node instanceof HTMLElement && node.dataset.chatTurn !== undefined) return;
    const bubble = node.querySelector('[data-user-text]')?.parentElement;
    if (!bubble) continue;
    flashUserBubble(bubble);
    return;
  }
}

function jumpTo(r: Rail, k: number) {
  if (r.host.virtualTurns && r.turns[k] !== undefined) {
    r.host.virtualTurns.jumpToTurn(r.turns[k]!);
  } else {
    r.host.scroller.scrollTop = Math.max(0, r.tops[k]! - 8);
  }
  flash(r, k);
  settle(r, k);
}

/** 单轮卡片：你说的话、第几轮、回复开头两行。只在选中的轮变化时改字。 */
function showPeek(r: Rail, k: number) {
  const { peek, peekUser, peekNo, peekReply } = r.el;
  if (k === -1) {
    peekUser.textContent = `更早 ${r.turns[0] ?? 0} 轮`;
    peekUser.dataset.muted = 'true';
    peekNo.textContent = '';
    peekReply.style.display = 'none';
  } else {
    const turn = r.turns[k] ?? 0;
    const preview = turnPreview(r.host.messages(), turn);
    peekUser.textContent = turn === 0 ? '开场' : preview.user || '…';
    peekUser.dataset.muted = String(turn === 0);
    peekNo.textContent = `第 ${turn} 轮`;
    peekReply.textContent = preview.reply;
    // line-clamp 自带 display，不能用 hidden 属性藏
    peekReply.style.display = preview.reply ? '' : 'none';
  }
  const height = peek.offsetHeight;
  const top = Math.max(8, Math.min(r.wrapHeight - height - 8, r.lastY - r.wrapTop - height / 2));
  peek.style.top = `${top}px`;
  peek.classList.add('on');
}

function select(r: Rail, k: number, force = false) {
  if (k !== r.sel || force) {
    if (k !== r.sel) r.host.haptic();
    r.sel = k;
    paint(r, k);
  }
  showPeek(r, k);
}

function stepWindow(r: Rail, dir: number): boolean {
  if (dir < 0 && r.start > 0) r.start -= 1;
  else if (dir > 0 && r.start + r.slots < loaded(r)) r.start += 1;
  else return false;
  return true;
}

/** 手指在标记上：对准哪格选哪格；拖出两头就按住继续翻，翻到头且还有更早时选「更早」。 */
function move(r: Rail, y: number) {
  r.lastY = y;
  const f = (y - r.railTop) / GAP;
  const last = r.slots - 1;
  const step = (dir: number) => stepWindow(r, dir);
  const done = (moved: boolean) => select(r, r.edge.dir() < 0 ? r.start : r.start + last, moved);
  const stuck = () => move(r, r.lastY);
  if (f < -0.7 && r.start > 0) return r.edge.start(-1, (-0.7 - f) * GAP, step, done, stuck);
  if (f > last + 0.7 && r.start + r.slots < loaded(r))
    return r.edge.start(1, (f - last - 0.7) * GAP, step, done, stuck);
  r.edge.stop();
  if (f < -0.7) return select(r, r.host.hasMore() && f < -1.3 ? -1 : 0);
  if (f > last + 0.7) return select(r, loaded(r) - 1);
  select(r, r.start + Math.max(0, Math.min(last, Math.round(f))));
}

function setCanceled(r: Rail, next: boolean) {
  if (next === r.canceled) return;
  r.canceled = next;
  r.el.peek.classList.toggle('cancel', next);
  if (next) r.edge.stop();
  else r.sel = -2;
}

function begin(r: Rail, event: PointerEvent) {
  if (!r.visible || r.disabled) return;
  event.preventDefault();
  r.el.hit.setPointerCapture?.(event.pointerId);
  ensureMeasured(r);
  if (!worthShowing(r)) return;
  r.scrubbing = true;
  r.canceled = false;
  r.sel = -2;
  r.railTop = r.el.marks.getBoundingClientRect().top;
  const wrap = r.el.hit.parentElement!.getBoundingClientRect();
  r.wrapTop = wrap.top;
  r.wrapHeight = wrap.height;
  r.scrollerLeft = r.host.scroller.getBoundingClientRect().left;
  window.clearTimeout(r.hideTimer);
  r.el.rail.classList.add('scrub');
  r.el.peek.classList.remove('cancel');
  move(r, event.clientY);
}

function drag(r: Rail, event: PointerEvent) {
  if (!r.scrubbing) return;
  setCanceled(r, event.clientX - r.scrollerLeft > CANCEL_PX);
  if (!r.canceled) move(r, event.clientY);
}

function finish(r: Rail, cancel: boolean) {
  if (!r.scrubbing) return;
  r.edge.stop();
  r.scrubbing = false;
  r.el.rail.classList.remove('scrub');
  r.el.peek.classList.remove('on', 'cancel');
  const k = cancel || r.canceled ? -2 : r.sel;
  r.canceled = false;
  if (k === -1 && r.host.canLoadEarlier()) {
    r.pendingEarlier = r.turns[0] ?? null;
    r.host.loadEarlier();
  } else if (k >= 0) {
    jumpTo(r, k);
  } else {
    settle(r, r.cur);
  }
  show(r);
}

/** 加载更早成功后：落在新加载这一页的最后一轮，接着往前翻。 */
function earlierLoaded(r: Rail) {
  if (r.pendingEarlier === null) return;
  const before = r.pendingEarlier;
  r.pendingEarlier = null;
  measure(r);
  let k = -1;
  for (let i = 0; i < r.turns.length && r.turns[i]! < before; i++) k = i;
  if (k >= 0) jumpTo(r, k);
  show(r);
}

/**
 * 进度条的全部交互：直接改 DOM，不走 React 重渲染；滚动时只读 scrollTop。
 * DOM 固定 13 个标记，对话多长都一样。
 */
export function createRailController(host: RailHost, el: RailElements): RailController {
  const r: Rail = {
    host,
    el,
    slotEls: Array.from(el.marks.children) as HTMLElement[],
    reduceMotion:
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches,
    edge: createEdgeStepper(() => r.scrubbing),
    anchors: [],
    tops: [],
    turns: [],
    dirty: true,
    slots: -1,
    start: 0,
    cur: -1,
    sel: -2,
    visible: false,
    disabled: false,
    scrubbing: false,
    canceled: false,
    hideTimer: 0,
    raf: 0,
    railTop: 0,
    lastY: 0,
    wrapTop: 0,
    wrapHeight: 0,
    scrollerLeft: 0,
    pendingEarlier: null,
  };
  const onScroll = () => {
    if (!r.raf) r.raf = window.requestAnimationFrame(() => sync(r));
  };
  const listeners: [string, (event: PointerEvent) => void][] = [
    ['pointerdown', (event) => begin(r, event)],
    ['pointermove', (event) => drag(r, event)],
    ['pointerup', () => finish(r, false)],
    ['pointercancel', () => finish(r, true)],
  ];
  host.scroller.addEventListener('scroll', onScroll, { passive: true });
  for (const [type, fn] of listeners) el.hit.addEventListener(type, fn as EventListener);
  const resize =
    typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => (r.dirty = true));
  resize?.observe(host.scroller);
  resize?.observe(host.content);

  return {
    markDirty: () => {
      r.dirty = true;
      r.cur = -1;
    },
    setDisabled: (next) => {
      r.disabled = next;
      if (!next) return;
      finish(r, true);
      hide(r);
    },
    earlierLoaded: () => earlierLoaded(r),
    earlierSettled: () => {
      r.pendingEarlier = null;
    },
    destroy: () => {
      r.edge.stop();
      hide(r);
      window.cancelAnimationFrame(r.raf);
      resize?.disconnect();
      host.scroller.removeEventListener('scroll', onScroll);
      for (const [type, fn] of listeners) el.hit.removeEventListener(type, fn as EventListener);
    },
  };
}
