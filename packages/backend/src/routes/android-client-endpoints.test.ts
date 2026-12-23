import Fastify from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ANDROID_CLIENT_UPDATE_CONFIG_KEY, ClientPolicySchema } from '@miniapp/shared';

const mocks = vi.hoisted(() => ({
  fetchRuntimeConfigEntry: vi.fn(),
  getAndroidPaymentConfig: vi.fn(),
  getAndroidOtaPublishSecret: vi.fn(),
  getWebPaymentConfig: vi.fn(),
  getProductAuthConfig: vi.fn(),
  publishAndroidOtaRelease: vi.fn(),
  oidcConfig: vi.fn<() => Record<string, unknown> | null>(() => null),
}));

vi.mock('../platform/runtime-config.js', () => ({
  fetchRuntimeConfigEntry: mocks.fetchRuntimeConfigEntry,
  getAndroidPaymentConfig: mocks.getAndroidPaymentConfig,
  getAndroidOtaPublishSecret: mocks.getAndroidOtaPublishSecret,
  getWebPaymentConfig: mocks.getWebPaymentConfig,
  getProductAuthConfig: mocks.getProductAuthConfig,
}));
vi.mock('../features/client-update/publish-android-ota.js', () => ({
  publishAndroidOtaRelease: mocks.publishAndroidOtaRelease,
}));
vi.mock('../features/product-auth/oidc.js', () => ({
  oidcConfig: () => mocks.oidcConfig(),
}));

import clientPolicyRoutes from './client-policy.js';
import clientUpdateRoutes from './client-update.js';
import { registerAndroidDownloadProxy } from './android-download-proxy.js';
import { registerPaymentCallbacks } from './payment-callbacks.js';

const VALID_SHA256 = 'b'.repeat(64);

describe('Android client policy, update manifest, and payment return routes', () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  it('resolves android client-policy with email enabled, telegram gated by OIDC readiness, and payment gated by android config', async () => {
    mocks.getProductAuthConfig.mockReturnValue({
      emailEnabled: true,
      origins: ['https://android.themijing.com'],
      webOrigin: 'https://web.themijing.com',
    });
    mocks.getWebPaymentConfig.mockReturnValue(null);
    mocks.getAndroidPaymentConfig.mockReturnValue(null);
    mocks.oidcConfig.mockReturnValue(null);

    const app = Fastify();
    await app.register(clientPolicyRoutes);

    const resDisabled = await app.inject({
      method: 'GET',
      url: '/api/client-policy?surface=android&schema_version=2',
    });
    expect(resDisabled.statusCode).toBe(200);
    const body = resDisabled.json().data;
    expect(body.surface).toBe('android');
    expect(body.features['auth.email'].state).toBe('enabled');
    expect(body.features['auth.telegram'].state).toBe('hidden');
    expect(body.authentication.telegram).toBe(false);
    expect(body.features['payment.checkout'].state).toBe('disabled');

    mocks.oidcConfig.mockReturnValue({ telegramEnabled: true });
    const resEnabled = await app.inject({
      method: 'GET',
      url: '/api/client-policy?surface=android&schema_version=2',
    });
    expect(resEnabled.statusCode).toBe(200);
    const enabledBody = resEnabled.json().data;
    expect(enabledBody.features['auth.telegram'].state).toBe('enabled');
    expect(enabledBody.authentication.telegram).toBe(true);

    // 版本 2 的前端对开关列表严格校验，多一个就整份解析失败，所以新开关只发给版本 3。
    expect(enabledBody.features).not.toHaveProperty(['chat.continuation_share']);
    expect(ClientPolicySchema.parse(enabledBody).features['chat.continuation_share'].state).toBe(
      'hidden'
    );
    const v3 = await app.inject({ url: '/api/client-policy?surface=android&schema_version=3' });
    const v3Body = v3.json().data;
    expect(v3Body.features['chat.continuation_share'].state).toBe('enabled');
    const future = {
      ...v3Body,
      features: { ...v3Body.features, 'future.entry': { state: 'enabled' } },
    };
    expect(ClientPolicySchema.safeParse(future).success).toBe(true);
  });

  it('serves android update manifest with ETag/304 and degrades safely on invalid config or DB failure', async () => {
    const app = Fastify();
    await app.register(clientUpdateRoutes);

    mocks.fetchRuntimeConfigEntry.mockResolvedValueOnce({
      version: 3,
      textValue: null,
      value: {
        enabled: true,
        ota: {
          bundle_version: '2026.12.09.1',
          min_shell_version: '1.0.0',
          sha256: VALID_SHA256,
          size_bytes: 1_234_567,
          urls: ['https://dl.themijing.com/android/ota/prod/2026.12.09.1.zip'],
          mandatory: false,
          release_notes: '体验优化',
        },
        shell: null,
      },
    });

    const first = await app.inject({ method: 'GET', url: '/api/client-update/android' });
    expect(first.statusCode).toBe(200);
    expect(mocks.fetchRuntimeConfigEntry).toHaveBeenCalledWith(ANDROID_CLIENT_UPDATE_CONFIG_KEY);
    expect(first.headers['cache-control']).toBe('public, max-age=60, must-revalidate');
    const etag = first.headers.etag as string;
    expect(etag).toBeTruthy();
    expect(first.json().data.enabled).toBe(true);

    mocks.fetchRuntimeConfigEntry.mockResolvedValueOnce({
      version: 3,
      textValue: null,
      value: {
        enabled: true,
        ota: {
          bundle_version: '2026.12.09.1',
          min_shell_version: '1.0.0',
          sha256: VALID_SHA256,
          size_bytes: 1_234_567,
          urls: ['https://dl.themijing.com/android/ota/prod/2026.12.09.1.zip'],
          mandatory: false,
          release_notes: '体验优化',
        },
        shell: null,
      },
    });
    const notModified = await app.inject({
      method: 'GET',
      url: '/api/client-update/android',
      headers: { 'if-none-match': etag },
    });
    expect(notModified.statusCode).toBe(304);

    mocks.fetchRuntimeConfigEntry.mockRejectedValueOnce(new Error('db_timeout'));
    const degraded = await app.inject({ method: 'GET', url: '/api/client-update/android' });
    expect(degraded.statusCode).toBe(200);
    expect(degraded.json().data).toEqual({
      schema_version: 1,
      enabled: false,
      ota: null,
      shell: null,
    });
  });

  it('renders safe deep-link HTML for /api/payment/return/android, handles wallet handoff, and strips unsafe order_id', async () => {
    mocks.getAndroidPaymentConfig.mockReturnValue({
      returnUrl: 'https://api.themijing.com/api/payment/return/android',
    });
    const findById = vi.fn().mockResolvedValue({
      id: 'ord_20261209_abc',
      status: 'completed',
      payment_type: 'alipay',
      amount_cents: 600,
      credits_amount: 600,
      bonus_credits: 0,
      provider_transaction_id: 'tx_1',
      credits_added: true,
      created_at: '2026-12-09T09:00:00.000Z',
      expires_at: '2026-12-09T09:15:00.000Z',
      paid_at: '2026-12-09T09:01:00.000Z',
      settled_by: 'webhook',
      product_type: 'credits',
      product_id: null,
      vip_duration_days: null,
      vip_bonus_credits: null,
      fulfillment_applied: true,
      vip_valid_until: null,
    });
    const app = Fastify();
    registerPaymentCallbacks(app, {
      orders: { findById } as never,
      gateway: { configured: true } as never,
    });

    const okRes = await app.inject({
      method: 'GET',
      url: '/api/payment/return/android?order_id=ord_20261209_abc',
    });
    expect(okRes.statusCode).toBe(200);
    expect(okRes.headers['cache-control']).toBe('no-store');
    expect(okRes.headers['content-security-policy']).toContain("default-src 'none'");
    expect(okRes.body).toContain('支付成功，已到账');
    expect(okRes.body).toContain('mijing://payment-return?order_id=ord_20261209_abc');
    expect(okRes.body).toContain(
      'intent://payment-return?order_id=ord_20261209_abc#Intent;scheme=mijing;package=com.mijing.app;end'
    );
    expect(okRes.body).toContain('MiuiBrowser');

    const alipayRes = await app.inject({
      method: 'GET',
      url: '/api/payment/return/android?order_id=ord_20261209_abc',
      headers: { 'user-agent': 'Mozilla/5.0 AlipayClient/10.5' },
    });
    expect(alipayRes.statusCode).toBe(200);
    expect(alipayRes.body).toContain('支付成功，已到账');
    expect(alipayRes.body).toContain('openInBrowser');
    expect(alipayRes.body).toContain('external-btn');
    expect(alipayRes.body).toContain(
      'https://api.themijing.com/api/payment/return/android?order_id=ord_20261209_abc&amp;external=1'
    );
    expect(alipayRes.body).not.toContain('event.preventDefault()');

    const externalRes = await app.inject({
      method: 'GET',
      url: '/api/payment/return/android?order_id=ord_20261209_abc&external=1',
      headers: { 'user-agent': 'Mozilla/5.0 AlipayClient/10.5' },
    });
    expect(externalRes.statusCode).toBe(200);
    expect(externalRes.body).toContain('href="mijing://payment-return?order_id=ord_20261209_abc"');

    const badRes = await app.inject({
      method: 'GET',
      url: '/api/payment/return/android?order_id=%22%3E%3Cscript%3Ealert(1)%3C/script%3E',
    });
    expect(badRes.statusCode).toBe(200);
    expect(badRes.body).toContain('href="mijing://payment-return"');
    expect(badRes.body).not.toContain('alert(1)');
  });

  it('guards /api/internal/client-update/android/ota with shared secret and publishes valid OTA payloads', async () => {
    const app = Fastify();
    await app.register(clientUpdateRoutes);
    const validPayload = {
      ota: {
        bundle_version: '2026.12.10.1-abcdef1',
        min_shell_version: '1.0.0',
        sha256: VALID_SHA256,
        size_bytes: 1_500_000,
        urls: ['https://dl.themijing.com/android/ota/prod/2026.12.10.1-abcdef1.zip'],
        mandatory: false,
        release_notes: '自动同步',
      },
      preserve_disabled: true,
    };

    mocks.getAndroidOtaPublishSecret.mockReturnValueOnce(null);
    const unconfigured = await app.inject({
      method: 'POST',
      url: '/api/internal/client-update/android/ota',
      payload: validPayload,
    });
    expect(unconfigured.statusCode).toBe(503);

    const secret = 's'.repeat(40);
    mocks.getAndroidOtaPublishSecret.mockReturnValue(secret);

    const unauthorized = await app.inject({
      method: 'POST',
      url: '/api/internal/client-update/android/ota',
      headers: { authorization: 'Bearer wrong-secret' },
      payload: validPayload,
    });
    expect(unauthorized.statusCode).toBe(401);

    const invalid = await app.inject({
      method: 'POST',
      url: '/api/internal/client-update/android/ota',
      headers: { authorization: `Bearer ${secret}` },
      payload: { ota: { bundle_version: '' } },
    });
    expect(invalid.statusCode).toBe(400);

    mocks.publishAndroidOtaRelease.mockResolvedValueOnce({
      version: 4,
      enabled: true,
      bundle_version: validPayload.ota.bundle_version,
      skipped: false,
    });
    const okRes = await app.inject({
      method: 'POST',
      url: '/api/internal/client-update/android/ota',
      headers: { authorization: `Bearer ${secret}` },
      payload: validPayload,
    });
    expect(okRes.statusCode).toBe(200);
    expect(okRes.json().data).toEqual({
      version: 4,
      enabled: true,
      bundle_version: validPayload.ota.bundle_version,
      skipped: false,
    });
    expect(mocks.publishAndroidOtaRelease).toHaveBeenCalledTimes(1);
  });

  it('streams whitelisted APK/OTA artifacts via R2 download proxy and rejects unsafe paths', async () => {
    const fetcher = vi.fn<typeof fetch>();
    const app = Fastify();
    registerAndroidDownloadProxy(app, { fetcher, origin: 'https://dl.themijing.com' });

    const badChannel = await app.inject({
      method: 'GET',
      url: '/api/client-update/android/download/secret/mijing-latest.apk',
    });
    expect(badChannel.statusCode).toBe(400);

    const badFile = await app.inject({
      method: 'GET',
      url: '/api/client-update/android/download/apk/evil.exe',
    });
    expect(badFile.statusCode).toBe(400);
    expect(fetcher).not.toHaveBeenCalled();

    fetcher.mockResolvedValueOnce(
      new Response(Buffer.from('PK\x03\x04fake-apk'), {
        status: 200,
        headers: {
          'content-type': 'application/vnd.android.package-archive',
          'content-length': '12',
          'content-disposition': 'attachment; filename="mijing-1.0.0.apk"',
          'cache-control': 'public, max-age=300',
          'accept-ranges': 'bytes',
        },
      })
    );
    const okApk = await app.inject({
      method: 'GET',
      url: '/api/client-update/android/download/apk/mijing-latest.apk',
    });
    expect(okApk.statusCode).toBe(200);
    expect(okApk.headers['content-type']).toBe('application/vnd.android.package-archive');
    expect(okApk.headers['content-disposition']).toBe('attachment; filename="mijing-1.0.0.apk"');
    expect(okApk.headers['cache-control']).toBe('public, max-age=300');
    expect(okApk.rawPayload.toString('utf8')).toBe('PK\x03\x04fake-apk');
    expect(fetcher).toHaveBeenCalledWith(
      'https://dl.themijing.com/android/apk/prod/mijing-latest.apk',
      expect.objectContaining({ method: 'GET', redirect: 'error' })
    );

    fetcher.mockResolvedValueOnce(
      new Response(null, {
        status: 200,
        headers: {
          'content-type': 'application/vnd.android.package-archive',
          'content-length': '4058583',
          'content-disposition': 'attachment; filename="mijing-1.0.0.apk"',
          'cache-control': 'public, max-age=300',
        },
      })
    );
    const headApk = await app.inject({
      method: 'HEAD',
      url: '/api/client-update/android/download/apk/mijing-latest.apk',
    });
    expect(headApk.statusCode).toBe(200);
    expect(headApk.headers['content-length']).toBe('4058583');
    expect(fetcher).toHaveBeenLastCalledWith(
      'https://dl.themijing.com/android/apk/prod/mijing-latest.apk',
      expect.objectContaining({ method: 'HEAD' })
    );

    fetcher.mockResolvedValueOnce(
      new Response(Buffer.from('part'), {
        status: 206,
        headers: {
          'content-type': 'application/zip',
          'content-length': '4',
          'content-range': 'bytes 0-3/10',
        },
      })
    );
    const partialOta = await app.inject({
      method: 'GET',
      url: '/api/client-update/android/download/ota/2026.12.21.1-abc1234.zip',
      headers: { range: 'bytes=0-3' },
    });
    expect(partialOta.statusCode).toBe(206);
    expect(partialOta.headers['content-range']).toBe('bytes 0-3/10');

    fetcher.mockResolvedValueOnce(new Response(null, { status: 404 }));
    const missing = await app.inject({
      method: 'GET',
      url: '/api/client-update/android/download/apk/mijing-9.9.9.apk',
    });
    expect(missing.statusCode).toBe(404);

    fetcher.mockRejectedValueOnce(new Error('network reset'));
    const failed = await app.inject({
      method: 'GET',
      url: '/api/client-update/android/download/apk/mijing-latest.apk',
    });
    expect(failed.statusCode).toBe(502);
  });
});
