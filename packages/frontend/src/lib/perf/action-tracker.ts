'use client';

import * as Sentry from '@sentry/nextjs';

import { createLogger } from '@/lib/logger';

import { getMetricDimensions, getNetworkTags } from './env-tags';
import { recordEngineeringEvent, recordEngineeringMeasurement } from './grafana';
import { TRACKED_ACTION_KINDS, type InteractionKind } from './grafana-schema';
import { engineeringRoute, resolvePageRoute } from './route-template';

const log = createLogger('perf');

/** 初值（PRD 决策 2026-10-21）：点击后 2.5 秒界面仍无反应，记为 action_stall。 */
export const ACTION_STALL_MS = 2_500;

export type TrackedAction = Exclude<keyof typeof TRACKED_ACTION_KINDS, 'send' | 'regenerate'>;

export interface StartActionOptions {
  /** 显式指定所属路由模板；省略时从当前 window.location.pathname 自动归一。 */
  route?: string;
  /** 交互反馈类型；省略时按动作默认注册类型判定。 */
  kind?: InteractionKind;
}

export interface ActionHandle {
  /** 界面给出反馈（路由切换完成 / 控件进入处理中状态 / UI 更新绘制）时调用。幂等。 */
  feedback: () => void;
  /** 操作或接口明确失败：停止看门狗，记录 error 终态而不污染成功耗时分布。 */
  fail: () => void;
  /** 该次动作已作废（被新点击取代或离页取消）：停止看门狗，也不记耗时。 */
  discard: () => void;
}

const pending = new Map<TrackedAction, ActionHandle>();

const roleplayActions = new Set<TrackedAction>([
  'select_character',
  'send_message',
  'create_conversation',
  'image_generate',
  'voice_generate',
]);

/** 跨路由跳转动作在目标页挂载时自动收口，确保 navigate 类动作拿到真实路由切换反馈耗时。 */
const ROUTE_PENDING_COMPLETIONS: Readonly<Record<string, readonly TrackedAction[]>> = {
  '/chat/:id': ['select_character', 'chat_list_open', 'creator_select_character'],
  '/create/studio/:id': ['create_conversation', 'plaza_remake'],
  '/create/work/:id': ['plaza_open_work'],
  '/create': ['novels_section_switch'],
  '/novels': ['novels_section_switch'],
  '/novels/:id/read': ['novel_start_read'],
  '/creation/characters/new': ['creation_new_character'],
};

function currentPageRoute(explicit?: string): string {
  if (explicit) return engineeringRoute(explicit);
  if (typeof window === 'undefined') return 'other';
  return engineeringRoute(resolvePageRoute(window.location.pathname));
}

function emitInteraction(
  action: ActiveAction,
  outcome: 'waiting' | 'stalled' | 'feedback' | 'error' | 'discarded',
  durationMs?: number
): void {
  try {
    if (outcome !== 'waiting') {
      const uiAttributes = {
        route: action.route,
        action: action.name,
        interaction_kind: action.kind,
        stage: 'feedback',
        outcome,
        source_measurement_version: 'ui_interaction_v1',
      };
      // 正常成功反馈仅发单条 measurement，避免双发 event 使 Loki 与网络流量翻倍；异常终态才发 terminal event。
      if (outcome === 'feedback' && durationMs !== undefined) {
        recordEngineeringMeasurement('ui.interaction', durationMs, uiAttributes);
      } else {
        recordEngineeringEvent('ui.interaction_terminal', uiAttributes);
      }
    }
    // 兼容既有 st-engineering-roleplay 看板，保留原 5 个动作的 roleplay.action 镜像。
    if (roleplayActions.has(action.name) && outcome !== 'error') {
      const legacyAttributes = {
        route: '/chat/:id',
        action: action.name,
        stage: 'feedback',
        outcome,
        source_measurement_version: 'action_foreground_v1',
      };
      recordEngineeringEvent('roleplay.action', legacyAttributes);
      if (durationMs !== undefined) {
        recordEngineeringMeasurement('roleplay.action', durationMs, legacyAttributes);
      }
    }
  } catch {
    // 工程镜像绝不能影响原始看门狗或业务流程。
  }
}

function safely(stage: string, fn: () => void): void {
  try {
    fn();
  } catch (error) {
    log.warn(`action tracker ${stage} failed`, error);
    try {
      Sentry.metrics.count('perf.instrument_error', 1, {
        attributes: { side: 'frontend', stage },
      });
    } catch {
      // 放弃。
    }
  }
}

/**
 * 切后台期间的等待不算用户体感卡顿：Android TG WebView 切后台会冻结网络/定时器，
 * 一批毫不相关的请求会在回到前台时同时"解冻"（已在生产 trace 中证实），
 * 这段时间不计入看门狗阈值，也不计入耗时，否则会把系统冻结误记成卡顿。
 */
interface ActiveAction {
  name: TrackedAction;
  route: string;
  kind: InteractionKind;
  startedAt: number;
  hiddenMs: number;
  hiddenSince: number | null;
  settled: boolean;
  stalled: boolean;
  timer: ReturnType<typeof setTimeout> | null;
}

const active = new Set<ActiveAction>();
let visibilityBound = false;

function elapsed(action: ActiveAction, now: number): number {
  const hidden = action.hiddenMs + (action.hiddenSince !== null ? now - action.hiddenSince : 0);
  return Math.max(0, now - action.startedAt - hidden);
}

function bindVisibility(): void {
  if (visibilityBound || typeof document === 'undefined') return;
  visibilityBound = true;
  document.addEventListener('visibilitychange', () => {
    if (active.size === 0) return;
    const now = performance.now();
    if (document.visibilityState === 'hidden') {
      for (const action of active) {
        action.hiddenSince = now;
        if (action.timer) {
          clearTimeout(action.timer);
          action.timer = null;
        }
      }
    } else {
      for (const action of active) {
        if (action.hiddenSince === null) continue;
        action.hiddenMs += now - action.hiddenSince;
        action.hiddenSince = null;
        if (!action.settled) armStallTimer(action);
      }
    }
  });
}

function armStallTimer(action: ActiveAction): void {
  const remaining = Math.max(0, ACTION_STALL_MS - elapsed(action, performance.now()));
  action.timer = setTimeout(() => raiseStall(action), remaining);
}

function raiseStall(action: ActiveAction): void {
  const firstStall = !action.stalled;
  action.stalled = true;
  if (firstStall) emitInteraction(action, 'stalled');
  safely('action_stall', () => {
    Sentry.withScope((scope) => {
      scope.setLevel('warning');
      scope.setFingerprint(['action_stall', action.name]);
      scope.setTags({
        perf_event: 'action_stall',
        action: action.name,
        route: action.route,
        ...getNetworkTags(),
      });
      scope.setContext('action_stall', {
        waitedMs: Math.round(elapsed(action, performance.now())),
      });
      Sentry.captureMessage('action_stall');
    });
  });
}

function settle(
  action: ActiveAction,
  handle: ActionHandle,
  outcome: 'feedback' | 'error' | 'discarded'
): void {
  if (action.settled) return;
  action.settled = true;
  if (action.timer) clearTimeout(action.timer);
  active.delete(action);
  if (pending.get(action.name) === handle) pending.delete(action.name);
  const durationMs = outcome === 'feedback' ? elapsed(action, performance.now()) : undefined;
  // instant 交互跳过 2.5s 定时器以降低高频点击开销；若绘制后实测已超 2.5s，仍补记 stalled。
  if (
    outcome === 'feedback' &&
    durationMs !== undefined &&
    durationMs >= ACTION_STALL_MS &&
    !action.stalled
  ) {
    action.stalled = true;
    emitInteraction(action, 'stalled');
  }
  emitInteraction(action, outcome, durationMs);
  if (outcome === 'feedback' && durationMs !== undefined) {
    safely('action_feedback', () => {
      // 即使已经判定过卡住，迟到的反馈也要记录，用来看实际等了多久；后台时长已排除在外。
      Sentry.metrics.distribution('action.feedback.duration', durationMs, {
        unit: 'millisecond',
        attributes: {
          action: action.name,
          route: action.route,
          stalled: String(action.stalled),
          ...getMetricDimensions(),
        },
      });
    });
  }
}

export function startAction(name: TrackedAction, options?: StartActionOptions): ActionHandle {
  bindVisibility();
  const now = performance.now();
  const kind = options?.kind ?? TRACKED_ACTION_KINDS[name];
  const action: ActiveAction = {
    name,
    route: currentPageRoute(options?.route),
    kind,
    startedAt: now,
    hiddenMs: 0,
    hiddenSince: typeof document !== 'undefined' && document.hidden ? now : null,
    settled: false,
    stalled: false,
    timer: null,
  };
  active.add(action);
  emitInteraction(action, 'waiting');
  // instant 类按钮不建 2.5s 定时器，减少高频点击的定时器分配/销毁开销。
  if (!action.hiddenSince && kind !== 'instant') {
    action.timer = setTimeout(() => raiseStall(action), ACTION_STALL_MS);
  }

  const handle: ActionHandle = {
    feedback: () => settle(action, handle, 'feedback'),
    fail: () => settle(action, handle, 'error'),
    discard: () => settle(action, handle, 'discarded'),
  };
  return handle;
}

/**
 * 反馈发生在另一个组件/路由里时用：发起方登记，目标方按名字完成。
 * 同名动作重复发起时以最新一次为准，旧的直接丢弃（不算卡住也不记耗时）。
 */
export function startPendingAction(name: TrackedAction, options?: StartActionOptions): void {
  // 必须真正作废旧的那次，否则它的看门狗还会触发，把一次已被取代的点击误报成卡住。
  pending.get(name)?.discard();
  pending.set(name, startAction(name, options));
}

/** 动作已失败/被取消：停止看门狗，也不记耗时。 */
export function discardPendingAction(name: TrackedAction): void {
  pending.get(name)?.discard();
}

export function failPendingAction(name: TrackedAction): void {
  pending.get(name)?.fail();
}

export function completePendingAction(name: TrackedAction): void {
  pending.get(name)?.feedback();
}

/** 目标路由挂载时统一收口所有挂起的跨页点击动作。 */
export function completePendingRouteActions(route: string): void {
  const actions = ROUTE_PENDING_COMPLETIONS[route];
  if (actions) {
    for (const action of actions) completePendingAction(action);
  }
  // message_action_jump 可能跳往任意业务页，离开消息详情页进入其他页即视为跳转反馈完成。
  if (route !== '/profile/messages/:id') completePendingAction('message_action_jump');
}

/** 状态更新后等浏览器真正绘制一帧再算「用户看到了反馈」。 */
export function feedbackAfterPaint(handle: ActionHandle): void {
  if (typeof requestAnimationFrame !== 'function') {
    handle.feedback();
    return;
  }
  requestAnimationFrame(() => setTimeout(handle.feedback, 0));
}

/** 轻量单行埋点：用于切 Tab、开弹层、切主题、复制等纯前端即时反馈按钮。 */
export function trackInstantInteraction(name: TrackedAction, route?: string): void {
  const handle = startAction(name, { route, kind: 'instant' });
  feedbackAfterPaint(handle);
}

/** 轻量异步埋点包装：单行接入 mutation/fetch，成功绘制后记 feedback，异常记 error。 */
export function trackAsyncAction<T>(
  name: TrackedAction,
  run: () => Promise<T>,
  options?: StartActionOptions
): Promise<T> {
  const action = startAction(name, options);
  return run().then(
    (value) => {
      feedbackAfterPaint(action);
      return value;
    },
    (error) => {
      action.fail();
      throw error;
    }
  );
}
