import {
  LOBBY_ROTATION_HEAD_SIZE,
  PublicLobbyHeadIdsSchema,
  fail,
  parseLobbySort,
} from '@miniapp/shared';
import * as Sentry from '@sentry/nextjs';

import { resolvePublicApiUrl } from '../../../../resolve-public-api-url.mjs';
import { createLobbyProxyObservation } from './proxy-observation';

// Resolve from Vercel's deployment context instead of reading the raw
// NEXT_PUBLIC_API_URL at runtime, where a stale project-wide Preview value can
// override the intended dev/PR target.
const BACKEND_URL = resolvePublicApiUrl();

export const revalidate = 0;
export const dynamic = 'force-dynamic';
const UPSTREAM_TIMEOUT_MS = 5_000;
// 「推荐」每次重排，不能缓存；榜单和「最新」顺序固定。
const PUBLIC_FIXED_ORDER_CACHE_CONTROL =
  'public, max-age=60, s-maxage=60, stale-while-revalidate=60';

function recordProxyDuration(startedAt: number, outcome: string, status: number): void {
  try {
    Sentry.metrics.distribution('lobby.proxy.duration', performance.now() - startedAt, {
      unit: 'millisecond',
      attributes: {
        route: '/api/lobby-characters',
        outcome,
        status_class: `${Math.floor(status / 100)}xx`,
      },
    });
  } catch {
    // Observability must not change proxy behavior.
  }
}

function captureProxyError(error: unknown): void {
  try {
    Sentry.withScope((scope) => {
      scope.setTags({ service: 'frontend-next-proxy', route: '/api/lobby-characters' });
      scope.setFingerprint(['frontend-next-proxy', 'lobby-characters']);
      Sentry.captureException(error);
    });
  } catch {
    // Preserve the original upstream error.
  }
}

export async function GET(request: Request) {
  const startedAt = performance.now();
  const observation = createLobbyProxyObservation(request);
  // Only forward allowlisted sort/selection values to the backend.
  const params = new URL(request.url).searchParams;
  const sort = parseLobbySort(params.get('sort'));
  const limit =
    sort === 'recommended' && params.get('limit') === String(LOBBY_ROTATION_HEAD_SIZE)
      ? `&limit=${LOBBY_ROTATION_HEAD_SIZE}`
      : '';

  const format = params.get('format') === 'advanced' && !limit ? '&format=advanced' : '';

  let selection = '';
  if (params.has('ids')) {
    const ids = PublicLobbyHeadIdsSchema.safeParse(params.get('ids'));
    if (
      !ids.success ||
      !limit ||
      params.get('sort') !== 'recommended' ||
      params.getAll('ids').length !== 1 ||
      params.getAll('sort').length !== 1 ||
      params.getAll('limit').length !== 1
    ) {
      recordProxyDuration(startedAt, 'bad_request', 400);
      observation.finish(400, 'rejected', 'BAD_REQUEST');
      return Response.json(
        { success: false, error: { code: 'BAD_REQUEST', message: '无效的角色列表' } },
        { status: 400, headers: observation.responseHeaders() }
      );
    }
    selection = `&ids=${ids.data.join(',')}`;
  }

  const upstreamStartedAt = performance.now();
  const deadline = AbortSignal.timeout(UPSTREAM_TIMEOUT_MS);
  try {
    const upstream = await fetch(
      `${BACKEND_URL}/api/characters?sort=${sort}${limit}${format}${selection}`,
      {
        cache: 'no-store',
        signal: AbortSignal.any([request.signal, deadline]),
        headers: { 'X-Request-Id': observation.requestId },
      }
    );
    observation.upstream(upstream.headers);
    const body = await upstream.text();
    const upstreamMs = performance.now() - upstreamStartedAt;
    recordProxyDuration(startedAt, upstream.ok ? 'ok' : 'http_error', upstream.status);
    const cacheControl =
      upstream.ok && sort !== 'recommended'
        ? PUBLIC_FIXED_ORDER_CACHE_CONTROL
        : 'no-store, no-cache, must-revalidate';

    const response = new Response(body, {
      status: upstream.status,
      headers: observation.responseHeaders({
        'Content-Type': upstream.headers.get('Content-Type') || 'application/json; charset=utf-8',
        'Cache-Control': cacheControl,
        'Server-Timing': `backend;dur=${upstreamMs.toFixed(1)}`,
      }),
    });
    observation.finish(
      upstream.status,
      upstream.ok ? 'succeeded' : upstream.status < 500 ? 'rejected' : 'failed'
    );
    return response;
  } catch (error) {
    const cancelled = request.signal.aborted;
    const timedOut = deadline.aborted;
    const status = cancelled ? 499 : timedOut ? 504 : 502;
    recordProxyDuration(
      startedAt,
      cancelled ? 'aborted' : timedOut ? 'timeout' : 'upstream_error',
      status
    );
    if (!cancelled) captureProxyError(error);
    observation.finish(
      status,
      cancelled ? 'cancelled' : timedOut ? 'timed_out' : 'failed',
      cancelled ? 'REQUEST_ABORTED' : timedOut ? 'UPSTREAM_TIMEOUT' : 'UPSTREAM_UNAVAILABLE'
    );
    // A thrown proxy error may become an HTML error page, hiding the recoverable
    // failure from the same JSON consumer used for successful catalogue responses.
    return Response.json(
      fail(
        cancelled ? 'REQUEST_ABORTED' : timedOut ? 'UPSTREAM_TIMEOUT' : 'UPSTREAM_UNAVAILABLE',
        cancelled ? '请求已取消' : '角色没加载出来，再试一次吧'
      ),
      {
        status,
        headers: observation.responseHeaders({
          'Cache-Control': 'no-store, no-cache, must-revalidate',
        }),
      }
    );
  }
}
