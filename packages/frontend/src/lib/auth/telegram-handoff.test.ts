import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiClientError } from '@/lib/api/client';

const mocks = vi.hoisted(() => ({
  exchangeApi: vi.fn(),
  confirmCookieSession: vi.fn(),
  finishAuthNavigation: vi.fn(),
}));

vi.mock('@/lib/api/auth', () => ({
  exchangeTelegramHandoffApi: mocks.exchangeApi,
  confirmCookieSession: mocks.confirmCookieSession,
}));
vi.mock('@/lib/auth/session', () => ({
  finishAuthNavigation: mocks.finishAuthNavigation,
  safeAuthReturn: (value: string | null | undefined) =>
    value && value.startsWith('/') && !value.startsWith('//') ? value : '/characters',
}));

import {
  clearPendingTelegramHandoff,
  exchangePendingTelegramHandoff,
  parseAndroidAuthReturn,
  readPendingTelegramHandoff,
  savePendingTelegramHandoff,
} from './telegram-handoff';
import {
  hasAndroidInAppTelegramAuth,
  openAndroidInAppTelegramAuth,
} from '@/lib/native/capacitor-bridge';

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
  };
}

const VALID_ID = 'A'.repeat(43);

describe('telegram-handoff helpers', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    const localStorage = createMemoryStorage();
    vi.stubGlobal('window', { localStorage });
  });

  afterEach(() => {
    clearPendingTelegramHandoff();
    vi.unstubAllGlobals();
  });

  it('persists pending handoff within 5-minute TTL and drops expired or malformed records', () => {
    savePendingTelegramHandoff({ handoffId: VALID_ID, returnTo: '/profile' });
    const saved = readPendingTelegramHandoff();
    expect(saved).toMatchObject({ handoffId: VALID_ID, returnTo: '/profile' });
    expect(readPendingTelegramHandoff(saved!.startedAt + 5 * 60_000 + 1)).toBeNull();
  });

  it('parses mijing://auth-return strictly', () => {
    expect(parseAndroidAuthReturn('mijing://auth-return?status=ok')).toEqual({ status: 'ok' });
    expect(parseAndroidAuthReturn('mijing://auth-return?status=error')).toEqual({
      status: 'error',
    });
    expect(parseAndroidAuthReturn('mijing://payment-return?order_id=123')).toBeNull();
    expect(parseAndroidAuthReturn('https://evil.example/auth-return')).toBeNull();
  });

  it('keeps storage on pending, deduplicates concurrent calls, and completes navigation on success', async () => {
    savePendingTelegramHandoff({ handoffId: VALID_ID, returnTo: '/profile' });

    mocks.exchangeApi.mockResolvedValueOnce({ status: 'pending' });
    const pendingResult = await exchangePendingTelegramHandoff();
    expect(pendingResult).toEqual({ status: 'pending' });
    expect(readPendingTelegramHandoff()).not.toBeNull();

    let resolveExchange!: (value: unknown) => void;
    mocks.exchangeApi.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveExchange = resolve;
      })
    );
    mocks.confirmCookieSession.mockResolvedValueOnce({
      userId: 'u-1',
      method: 'telegram',
      displayName: '你',
      expiresAt: null,
    });

    const first = exchangePendingTelegramHandoff();
    const second = exchangePendingTelegramHandoff();
    resolveExchange({
      status: 'completed',
      returnTo: '/chats',
      session: { userId: 'u-1', method: 'telegram', displayName: '你', expiresAt: null },
    });

    const [r1, r2] = await Promise.all([first, second]);
    expect(r1).toEqual({ status: 'completed' });
    expect(r2).toEqual({ status: 'completed' });
    expect(mocks.exchangeApi).toHaveBeenCalledTimes(2);
    expect(mocks.confirmCookieSession).toHaveBeenCalledOnce();
    expect(mocks.finishAuthNavigation).toHaveBeenCalledWith('/chats');
    expect(readPendingTelegramHandoff()).toBeNull();
  });

  it('clears storage on 401 expired state', async () => {
    savePendingTelegramHandoff({ handoffId: VALID_ID, returnTo: '/profile' });
    mocks.exchangeApi.mockRejectedValueOnce(
      new ApiClientError('登录流程已失效', 401, 'INVALID_OIDC_STATE')
    );

    const res = await exchangePendingTelegramHandoff();
    expect(res).toEqual({ status: 'expired', message: '登录流程已失效' });
    expect(readPendingTelegramHandoff()).toBeNull();
  });
});

describe('openAndroidInAppTelegramAuth bridge', () => {
  const BRIDGE_URL = 'https://api.stmini.new.tg/api/auth/telegram/bridge?t=ticket-123';

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('rejects non-bridge or non-https URLs without invoking native plugins', async () => {
    const openAuth = vi.fn();
    vi.stubGlobal('window', {
      Capacitor: { Plugins: { AndroidTelegramAuth: { openAuth } } },
    });

    await expect(
      openAndroidInAppTelegramAuth('http://api.stmini.new.tg/api/auth/telegram/bridge?t=1')
    ).resolves.toEqual({
      status: 'invalid',
      launchedTelegram: false,
    });
    await expect(openAndroidInAppTelegramAuth('https://evil.example/login?t=1')).resolves.toEqual({
      status: 'invalid',
      launchedTelegram: false,
    });
    expect(openAuth).not.toHaveBeenCalled();
  });

  it('uses AndroidTelegramAuth plugin when available and returns completed / use_email / closed outcomes', async () => {
    const openAuth = vi
      .fn()
      .mockResolvedValueOnce({ status: 'completed', launchedTelegram: true })
      .mockResolvedValueOnce({ status: 'use_email', launchedTelegram: false })
      .mockResolvedValueOnce({ status: 'closed', launchedTelegram: false });
    vi.stubGlobal('window', {
      Capacitor: { Plugins: { AndroidTelegramAuth: { openAuth } } },
    });

    expect(hasAndroidInAppTelegramAuth()).toBe(true);
    await expect(openAndroidInAppTelegramAuth(BRIDGE_URL)).resolves.toEqual({
      status: 'completed',
      launchedTelegram: true,
    });
    await expect(openAndroidInAppTelegramAuth(BRIDGE_URL)).resolves.toEqual({
      status: 'use_email',
      launchedTelegram: false,
    });
    await expect(openAndroidInAppTelegramAuth(BRIDGE_URL)).resolves.toEqual({
      status: 'closed',
      launchedTelegram: false,
    });
  });

  it('falls back to external browser when user picks fallback_browser or on old APK without plugin', async () => {
    const browserOpen = vi.fn().mockResolvedValue(undefined);
    const openAuth = vi
      .fn()
      .mockResolvedValueOnce({ status: 'fallback_browser', launchedTelegram: false });
    vi.stubGlobal('window', {
      Capacitor: {
        Plugins: {
          AndroidTelegramAuth: { openAuth },
          Browser: { open: browserOpen },
        },
      },
    });

    await expect(openAndroidInAppTelegramAuth(BRIDGE_URL)).resolves.toEqual({
      status: 'fallback_browser',
      launchedTelegram: false,
    });
    expect(browserOpen).toHaveBeenCalledWith({
      url: BRIDGE_URL,
      presentationStyle: 'fullscreen',
    });

    browserOpen.mockClear();
    vi.stubGlobal('window', {
      Capacitor: { Plugins: { Browser: { open: browserOpen } } },
    });
    expect(hasAndroidInAppTelegramAuth()).toBe(false);
    await expect(openAndroidInAppTelegramAuth(BRIDGE_URL)).resolves.toEqual({
      status: 'fallback_browser',
      launchedTelegram: false,
    });
    expect(browserOpen).toHaveBeenCalledOnce();
  });
});
