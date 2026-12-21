import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  rawInitData: null as string | null,
}));

vi.mock('@/lib/telegram/auth', () => ({
  getRawInitData: () => state.rawInitData,
  INIT_DATA_HEADER: 'X-Init-Data',
}));

vi.mock('@/lib/logger', () => ({
  createLogger: () => ({ debug: vi.fn(), warn: vi.fn(), error: vi.fn() }),
}));

vi.mock('@/lib/sentry/client', () => ({ sendSentryLog: vi.fn() }));
vi.mock('@sentry/nextjs', () => ({
  addBreadcrumb: vi.fn(),
  metrics: { distribution: vi.fn(), count: vi.fn() },
  captureMessage: vi.fn(),
  withScope: vi.fn(),
}));
vi.mock('@/lib/perf/grafana', () => ({
  isEngineeringTelemetryEnabled: () => false,
  recordEngineeringMeasurement: vi.fn(),
  recordEngineeringEvent: vi.fn(),
}));

import {
  __resetTelegramCookieSessionForTests,
  canUseTelegramCookieGet,
  isSameSiteApiOrigin,
  markTelegramCookieReady,
} from './telegram-cookie-session';

const TG_INIT_1001 = `user=${encodeURIComponent(JSON.stringify({ id: 1001, first_name: 'Alice' }))}&hash=abc`;
const TG_INIT_2002 = `user=${encodeURIComponent(JSON.stringify({ id: 2002, first_name: 'Bob' }))}&hash=def`;

function createMemoryStorage() {
  const store = new Map<string, string>();
  return {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, value);
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
    clear: () => {
      store.clear();
    },
  };
}

function createStubWindow(origin: string) {
  const listeners = new Map<string, Set<EventListener>>();
  return {
    location: new URL(`${origin}/chats`),
    addEventListener: (type: string, listener: EventListener) => {
      const set = listeners.get(type) ?? new Set<EventListener>();
      set.add(listener);
      listeners.set(type, set);
    },
    removeEventListener: (type: string, listener: EventListener) => {
      listeners.get(type)?.delete(listener);
    },
    dispatchEvent: (event: Event) => {
      for (const listener of listeners.get(event.type) ?? []) listener(event);
      return true;
    },
  };
}

describe('isSameSiteApiOrigin', () => {
  it('accepts same-site HTTPS domains and rejects cross-site, PSL, or non-HTTPS', () => {
    expect(isSameSiteApiOrigin('https://app.themijing.com', 'https://api.themijing.com')).toBe(
      true
    );
    expect(isSameSiteApiOrigin('https://android.themijing.com', 'https://api.themijing.com')).toBe(
      true
    );
    expect(isSameSiteApiOrigin('https://stmini.new.tg', 'https://api.stmini.new.tg')).toBe(true);
    expect(
      isSameSiteApiOrigin(
        'https://app.themijing.com',
        'https://stminiapp-production.up.railway.app'
      )
    ).toBe(false);
    expect(
      isSameSiteApiOrigin('https://st-miniapp-frontend.vercel.app', 'https://api.themijing.com')
    ).toBe(false);
    expect(isSameSiteApiOrigin('https://a.vercel.app', 'https://b.vercel.app')).toBe(false);
    expect(isSameSiteApiOrigin('http://localhost:3000', 'http://localhost:3001')).toBe(false);
  });
});

describe('Telegram cold-start cookie exchange & simpleCorsGet fallback', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubEnv('NEXT_PUBLIC_API_URL', 'https://api.themijing.com');
    vi.stubGlobal('window', createStubWindow('https://app.themijing.com'));
    vi.stubGlobal('localStorage', createMemoryStorage());
    __resetTelegramCookieSessionForTests();
    state.rawInitData = TG_INIT_1001;
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('first visit exchanges initData for cookie, then GETs become Simple CORS Requests while POST keeps initData', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            success: true,
            data: {
              userId: 'u-1001',
              method: 'telegram',
              displayName: 'Alice',
              expiresAt: '2027-01-20T00:00:00Z',
              telegramUserId: '1001',
            },
          }),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ success: true, data: { items: [] } }), { status: 200 })
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ success: true, data: { ok: true } }), { status: 200 })
      );
    vi.stubGlobal('fetch', fetchMock);

    const [{ fetchProductSession }, { apiClient }] = await Promise.all([
      import('@/lib/api/auth'),
      import('@/lib/api/client'),
    ]);

    const session = await fetchProductSession();
    expect(session?.userId).toBe('u-1001');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [exchangeUrl, exchangeInit] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(exchangeUrl).toBe('https://api.themijing.com/api/auth/telegram/miniapp-session');
    expect(exchangeInit.method).toBe('POST');
    expect(exchangeInit.credentials).toBe('include');
    expect(new Headers(exchangeInit.headers).get('X-Init-Data')).toBe(TG_INIT_1001);

    // 后续 GET 走 CORS Simple Request（无自定义头 + credentials: include）
    await apiClient('/api/v1/conversations/groups');
    const [, getInit] = fetchMock.mock.calls[1] as [string, RequestInit];
    const getHeaders = new Headers(getInit.headers);
    expect(getInit.credentials).toBe('include');
    expect(getHeaders.get('X-Init-Data')).toBeNull();
    expect(getHeaders.get('X-Request-Id')).toBeNull();
    expect(getHeaders.get('X-Client-Surface')).toBeNull();

    // 非 GET 写操作仍走 X-Init-Data + credentials: omit，不依赖 WEB_AUTH_ORIGINS
    await apiClient('/api/wallet/checkin', { method: 'POST', body: JSON.stringify({}) });
    const [, postInit] = fetchMock.mock.calls[2] as [string, RequestInit];
    const postHeaders = new Headers(postInit.headers);
    expect(postInit.credentials).toBe('omit');
    expect(postHeaders.get('X-Init-Data')).toBe(TG_INIT_1001);
    expect(postHeaders.get('X-Request-Id')).toBeTruthy();
  });

  it('returning visit with matching stored TG uid skips POST and uses Simple GET /api/auth/session', async () => {
    localStorage.setItem('st_tg_cookie_uid', '1001');
    const fetchMock = vi.fn().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          success: true,
          data: {
            userId: 'u-1001',
            method: 'telegram',
            displayName: 'Alice',
            expiresAt: null,
            telegramUserId: '1001',
          },
        }),
        { status: 200 }
      )
    );
    vi.stubGlobal('fetch', fetchMock);

    const { fetchProductSession } = await import('@/lib/api/auth');
    const session = await fetchProductSession();
    expect(session?.userId).toBe('u-1001');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://api.themijing.com/api/auth/session');
    expect(init.credentials).toBe('include');
    expect(new Headers(init.headers).get('X-Init-Data')).toBeNull();
    expect(new Headers(init.headers).get('X-Request-Id')).toBeNull();
  });

  it('switches Telegram account safely without sending stale account cookie', async () => {
    localStorage.setItem('st_tg_cookie_uid', '1001');
    state.rawInitData = TG_INIT_2002;
    expect(canUseTelegramCookieGet(TG_INIT_2002, 'https://api.themijing.com')).toBe(false);

    const fetchMock = vi.fn().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          success: true,
          data: {
            userId: 'u-2002',
            method: 'telegram',
            displayName: 'Bob',
            expiresAt: '2027-01-20T00:00:00Z',
            telegramUserId: '2002',
          },
        }),
        { status: 200 }
      )
    );
    vi.stubGlobal('fetch', fetchMock);

    const { fetchProductSession } = await import('@/lib/api/auth');
    const session = await fetchProductSession();
    expect(session?.userId).toBe('u-2002');
    expect((fetchMock.mock.calls[0] as [string])[0]).toBe(
      'https://api.themijing.com/api/auth/telegram/miniapp-session'
    );
    expect(localStorage.getItem('st_tg_cookie_uid')).toBe('2002');
  });

  it('self-heals when WebView drops cookie mid-session: retries once with X-Init-Data without st_auth_expired', async () => {
    const expiredSpy = vi.fn();
    window.addEventListener('st_auth_expired', expiredSpy);
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            success: false,
            error: { code: 'UNAUTHORIZED', message: '请重新登录' },
          }),
          {
            status: 401,
          }
        )
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ success: true, data: { items: ['ok'] } }), { status: 200 })
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ success: true, data: { next: true } }), { status: 200 })
      );
    vi.stubGlobal('fetch', fetchMock);

    const [{ apiClient }, cookieMod] = await Promise.all([
      import('@/lib/api/client'),
      import('@/lib/auth/telegram-cookie-session'),
    ]);
    cookieMod.markTelegramCookieReady('1001');

    const first = await apiClient<{ items: string[] }>('/api/v1/conversations/groups');
    expect(first.items).toEqual(['ok']);
    expect(expiredSpy).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    // 第一次是 Cookie Simple GET，第二次自愈切回 X-Init-Data + omit
    expect((fetchMock.mock.calls[0] as [string, RequestInit])[1].credentials).toBe('include');
    const [, fallbackInit] = fetchMock.mock.calls[1] as [string, RequestInit];
    expect(fallbackInit.credentials).toBe('omit');
    expect(new Headers(fallbackInit.headers).get('X-Init-Data')).toBe(TG_INIT_1001);

    // 锁定禁用后，后续 GET 直接走 X-Init-Data 不再尝试 Cookie
    await apiClient('/api/characters/social');
    const [, thirdInit] = fetchMock.mock.calls[2] as [string, RequestInit];
    expect(thirdInit.credentials).toBe('omit');
    expect(new Headers(thirdInit.headers).get('X-Init-Data')).toBe(TG_INIT_1001);
    window.removeEventListener('st_auth_expired', expiredSpy);
  });

  it('falls back cleanly when rolling deploy backend returns 404 for miniapp-session', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ success: false, error: { code: 'NOT_FOUND', message: 'not found' } }),
          {
            status: 404,
          }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            success: true,
            data: { userId: 'u-1001', method: 'telegram', displayName: 'Alice', expiresAt: null },
          }),
          { status: 200 }
        )
      );
    vi.stubGlobal('fetch', fetchMock);

    const { fetchProductSession } = await import('@/lib/api/auth');
    const session = await fetchProductSession();
    expect(session?.userId).toBe('u-1001');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const [secondUrl, secondInit] = fetchMock.mock.calls[1] as [string, RequestInit];
    expect(secondUrl).toBe('https://api.themijing.com/api/auth/session');
    expect(secondInit.credentials).toBe('omit');
    expect(new Headers(secondInit.headers).get('X-Init-Data')).toBe(TG_INIT_1001);
  });

  it('re-exchanges cookie when returning visit GET /api/auth/session returns 401 (expired cookie)', async () => {
    localStorage.setItem('st_tg_cookie_uid', '1001');
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ success: false, error: { code: 'UNAUTHORIZED', message: 'expired' } }),
          {
            status: 401,
          }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            success: true,
            data: {
              userId: 'u-1001',
              method: 'telegram',
              displayName: 'Alice',
              expiresAt: '2027-01-20T00:00:00Z',
              telegramUserId: '1001',
            },
          }),
          { status: 200 }
        )
      );
    vi.stubGlobal('fetch', fetchMock);

    const { fetchProductSession } = await import('@/lib/api/auth');
    const session = await fetchProductSession();
    expect(session?.userId).toBe('u-1001');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect((fetchMock.mock.calls[0] as [string])[0]).toBe(
      'https://api.themijing.com/api/auth/session'
    );
    expect((fetchMock.mock.calls[1] as [string])[0]).toBe(
      'https://api.themijing.com/api/auth/telegram/miniapp-session'
    );
  });
});

// Keep markTelegramCookieReady referenced for type-check parity
void markTelegramCookieReady;
