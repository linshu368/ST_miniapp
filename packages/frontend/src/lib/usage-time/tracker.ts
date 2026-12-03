import {
  USAGE_TIME_MAX_SECONDS_PER_ITEM,
  type UsageArea,
  type UsageTimeReport,
} from '@miniapp/shared';

export const USAGE_TICK_MS = 5_000;
export const USAGE_FLUSH_MS = 60_000;
/**
 * 最后一次操作后还算"在用"的时长。读一段回复、看一页小说一般 30–90 秒不点屏，2 分钟能覆盖正常阅读，
 * 又把挂机计入控制在 2 分钟以内；所有板块同一规则，占比才可比。
 */
export const USAGE_IDLE_MS = 120_000;
/** 定时器在后台或卡顿时会被推迟；单拍最多记 10 秒，避免把冻结的时间整段算进去。 */
const MAX_TICK_GAP_MS = 10_000;

/** 板块由路由决定（底部导航五个主路由 + 子页面）；看板按这些 id 汇总。 */
export function usageAreaForPath(pathname: string | null | undefined): UsageArea {
  if (!pathname) return 'other';
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
  const under = (prefix: string) => path === prefix || path.startsWith(`${prefix}/`);
  if (path.startsWith('/chat/')) return 'chat';
  if (path === '/chats') return 'chat_list';
  if (path === '/characters' || path.startsWith('/creators/')) return 'lobby';
  if (under('/wishes')) return 'wishes';
  if (/^\/novels\/[^/]+\/read$/.test(path)) return 'novel_read';
  if (under('/novels')) return 'novel_store';
  if (under('/create')) return 'image';
  if (under('/creation')) return 'creation';
  if (path === '/vip' || under('/profile/recharge')) return 'recharge';
  if (under('/profile')) return 'profile';
  return 'other';
}

/**
 * 有效使用时长计时：页面可见且最近 USAGE_IDLE_MS 内有操作，才把时间记到当前板块。
 * 只累计毫秒，取整秒上报，余数留到下次；不持久化（丢失上限约一个上报周期）。
 */
export class UsageTimeTracker {
  private readonly pendingMs = new Map<UsageArea, number>();
  private lastTick: number;
  private lastInteraction: number;

  constructor(
    private area: UsageArea,
    now: number,
    private visible: boolean
  ) {
    this.lastTick = now;
    this.lastInteraction = now;
  }

  tick(now: number): void {
    const elapsed = Math.min(Math.max(0, now - this.lastTick), MAX_TICK_GAP_MS);
    this.lastTick = now;
    if (!this.visible || now - this.lastInteraction > USAGE_IDLE_MS) return;
    this.pendingMs.set(this.area, (this.pendingMs.get(this.area) ?? 0) + elapsed);
  }

  /** 先按旧板块结算到此刻再切换，路由变化不串板块。 */
  setArea(area: UsageArea, now: number): void {
    if (area === this.area) return;
    this.tick(now);
    this.area = area;
  }

  interact(now: number): void {
    this.lastInteraction = now;
  }

  /** 切后台前结算；回到前台算一次操作，并且不把后台那段时间补进来。 */
  setVisible(visible: boolean, now: number): void {
    this.tick(now);
    this.visible = visible;
    if (visible) {
      this.lastTick = now;
      this.lastInteraction = now;
    }
  }

  takeReport(): UsageTimeReport['items'] {
    const items: UsageTimeReport['items'] = [];
    for (const [area, ms] of this.pendingMs) {
      const seconds = Math.min(Math.floor(ms / 1000), USAGE_TIME_MAX_SECONDS_PER_ITEM);
      if (seconds < 1) continue;
      items.push({ area, seconds });
      this.pendingMs.set(area, ms % 1000);
    }
    return items;
  }
}
