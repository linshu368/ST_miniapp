/**
 * 浏览器端短请求并发帽：压低入场齐射，critical 插队，长耗时接口绕过。
 * 只限制「同时 in-flight」；排队等待不占槽，避免重试退避占死名额。
 */

import { detectRuntimeClientSurface } from '@/lib/policy/runtime-surface';

export type RequestPriority = 'critical' | 'normal' | 'background';

const PRIORITY_RANK: Record<RequestPriority, number> = {
  critical: 0,
  normal: 1,
  background: 2,
};

/**
 * 分端短请求并发帽：
 * - Web / Android 原生壳走 HTTP/2，放宽至 6（非 critical 4）消除 3–5s 队列堆积；
 * - Telegram WebView 相对保守设为 4（非 critical 3），仍保留 critical 专用插队槽。
 */
function defaultMaxInFlight(): number {
  if (typeof window === 'undefined') return 4;
  return detectRuntimeClientSurface() === 'telegram' ? 4 : 6;
}

let maxInFlightOverride: number | null = null;
let inFlightCritical = 0;
let inFlightNonCritical = 0;

function activeMaxInFlight(): number {
  return maxInFlightOverride ?? defaultMaxInFlight();
}

function activeNonCriticalLimit(cap: number): number {
  if (cap <= 1) return 1;
  // 并发帽 >= 6 时预留 2 个 critical 槽，其余场景预留 1 个 critical 槽。
  return cap >= 6 ? cap - 2 : cap - 1;
}

type Waiter = {
  priority: RequestPriority;
  resolve: () => void;
  reject: (error: Error) => void;
  signal?: AbortSignal;
  onAbort?: () => void;
};

const waiters: Waiter[] = [];

function totalInFlight(): number {
  return inFlightCritical + inFlightNonCritical;
}

function canAcquire(priority: RequestPriority): boolean {
  const cap = activeMaxInFlight();
  if (priority === 'critical') return totalInFlight() < cap;
  // Keep dedicated slot(s) available for navigation/playback work. A test or
  // constrained WebView configured with a single slot must still make progress.
  return totalInFlight() < activeNonCriticalLimit(cap);
}

function markAcquired(priority: RequestPriority): void {
  if (priority === 'critical') inFlightCritical += 1;
  else inFlightNonCritical += 1;
}

function wakeNext(): void {
  const cap = activeMaxInFlight();
  while (totalInFlight() < cap && waiters.length > 0) {
    waiters.sort((a, b) => PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority]);
    const nextIndex = waiters.findIndex((waiter) => canAcquire(waiter.priority));
    if (nextIndex < 0) return;
    const [next] = waiters.splice(nextIndex, 1);
    if (!next) return;
    if (next.signal?.aborted) {
      next.reject(
        next.signal.reason instanceof Error
          ? next.signal.reason
          : new DOMException('Aborted', 'AbortError')
      );
      continue;
    }
    if (next.onAbort && next.signal) {
      next.signal.removeEventListener('abort', next.onAbort);
    }
    markAcquired(next.priority);
    next.resolve();
  }
}

function acquire(priority: RequestPriority, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(
      signal.reason instanceof Error ? signal.reason : new DOMException('Aborted', 'AbortError')
    );
  }
  if (canAcquire(priority)) {
    markAcquired(priority);
    return Promise.resolve();
  }
  return new Promise<void>((resolve, reject) => {
    const waiter: Waiter = {
      priority,
      resolve,
      reject,
      signal,
    };
    const onAbort = () => {
      const index = waiters.indexOf(waiter);
      if (index >= 0) waiters.splice(index, 1);
      reject(
        signal?.reason instanceof Error ? signal.reason : new DOMException('Aborted', 'AbortError')
      );
    };
    waiter.onAbort = onAbort;
    waiters.push(waiter);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function release(priority: RequestPriority): void {
  if (priority === 'critical') inFlightCritical = Math.max(0, inFlightCritical - 1);
  else inFlightNonCritical = Math.max(0, inFlightNonCritical - 1);
  wakeNext();
}

/**
 * 占用一个短请求槽后执行；`bypass` 不排队（生成/上传等长耗时）。
 * 调用方 abort 时若仍在排队则直接失败且不占槽。
 */
export async function withRequestSlot<T>(
  priority: RequestPriority | 'bypass',
  signal: AbortSignal | undefined,
  run: () => Promise<T>
): Promise<T> {
  if (priority === 'bypass') return run();
  await acquire(priority, signal);
  try {
    return await run();
  } finally {
    release(priority);
  }
}

export function getRequestConcurrencyStats(): {
  inFlight: number;
  waiting: number;
  maxInFlight: number;
} {
  return { inFlight: totalInFlight(), waiting: waiters.length, maxInFlight: activeMaxInFlight() };
}

/** 仅测试：恢复默认帽与空队列。 */
export function __resetRequestConcurrencyForTests(nextMax?: number): void {
  maxInFlightOverride = nextMax ?? null;
  inFlightCritical = 0;
  inFlightNonCritical = 0;
  for (const waiter of waiters.splice(0, waiters.length)) {
    if (waiter.onAbort && waiter.signal) {
      waiter.signal.removeEventListener('abort', waiter.onAbort);
    }
    waiter.reject(new Error('request concurrency reset'));
  }
}
