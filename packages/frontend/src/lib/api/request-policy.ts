import { DEFAULT_REQUEST_TIMEOUT_MS } from '@/lib/perf/request-timing';
import type { RequestPriority } from '@/lib/api/request-concurrency';

/** 普通接口 p95 偶发 10 秒，20 秒是「用户已经不会再等」的初值，需按基线校准。 */
const DEFAULT_TIMEOUT_MS = DEFAULT_REQUEST_TIMEOUT_MS;
/** 服务端上游（图片/语音生成、上传）本身最长 180 秒，客户端不能比服务端先放弃。 */
const LONG_RUNNING_TIMEOUT_MS = 200_000;
const LONG_RUNNING_PATHS = [
  /\/messages\/[^/?]+\/(image|image-description|voice)(\?|$)/,
  /\/image-plaza\/conversations\/[^/?]+\/attempts(\?|$)/,
  /\/image-plaza\/references(\?|$)/,
];

export function isLongRunningPath(path: string): boolean {
  return LONG_RUNNING_PATHS.some((pattern) => pattern.test(path));
}

export function resolveTimeoutMs(path: string): number {
  return isLongRunningPath(path) ? LONG_RUNNING_TIMEOUT_MS : DEFAULT_TIMEOUT_MS;
}

/**
 * 未显式传 priority 时：角色卡/会话详情等入场 P0 为 critical；其余 normal。
 * latest-badge / latest-seen 走 normal，避免和列表抢槽。
 */
export function resolveRequestPriority(
  path: string,
  method: string,
  explicit?: RequestPriority
): RequestPriority | 'bypass' {
  if (isLongRunningPath(path)) return 'bypass';
  if (explicit) return explicit;

  if (method === 'GET' && path === '/api/auth/session') return 'critical';
  if (method === 'POST' && path === '/api/auth/telegram/miniapp-session') return 'critical';
  if (method === 'POST' && path === '/api/wallet/checkin') return 'critical';
  if (method === 'GET' && /^\/api\/creators\/[^/?]+\/characters(\?|$)/.test(path)) {
    return 'critical';
  }
  if (
    method === 'GET' &&
    (/^\/api\/novels\/feed(\?|$)/.test(path) ||
      /^\/api\/novels\/[^/?]+(\/chapters\/[^/?]+)?(\?|$)/.test(path))
  ) {
    return 'critical';
  }
  if (method === 'GET' && (path === '/api/favorites' || path.startsWith('/api/favorites?'))) {
    return 'critical';
  }
  // 角色详情为 P0；latest-badge / latest-seen 不是。
  if (
    method === 'GET' &&
    /^\/api\/characters\/[^/?]+$/.test(path) &&
    !path.endsWith('/latest-badge') &&
    !path.endsWith('/latest-seen')
  ) {
    return 'critical';
  }
  if (method === 'GET' && path.startsWith('/api/characters?')) return 'critical';
  if (method === 'GET' && path === '/api/characters') return 'critical';
  if (method === 'GET' && /^\/api\/v1\/conversations\/[^/?]+$/.test(path)) return 'critical';
  if (
    method === 'POST' &&
    (path === '/api/v1/conversations' || path.startsWith('/api/v1/conversations?'))
  ) {
    return 'critical';
  }
  if (method === 'POST' && path === '/api/image-plaza/conversations') return 'critical';
  if (method === 'GET' && path.startsWith('/api/image-plaza/feed')) return 'critical';
  if (
    method === 'GET' &&
    /^\/api\/image-plaza\/(config|conversations\/[^/?]+|works\/[^/?]+)(\?|$)/.test(path)
  ) {
    return 'critical';
  }
  return 'normal';
}
