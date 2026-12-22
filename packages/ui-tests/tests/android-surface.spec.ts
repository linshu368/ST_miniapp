import type { Page } from '@playwright/test';
import { test, expect, expectMobileLayout, previewApiUrl } from './fixtures.js';

/** 注入轻量 Capacitor Android 原生壳模拟对象，复验前端原生桥接、更新状态机与端策略消费。 */
async function installMockAndroidCapacitor(page: Page, shellVersion = '1.0.0') {
  await page.addInitScript((version: string) => {
    const listeners = new Map<string, Set<(event: Record<string, unknown>) => void>>();
    const calls = {
      notifyAppReady: 0,
      splashHidden: 0,
      openedUrls: [] as string[],
      browserClosed: 0,
      exited: 0,
    };

    const emit = (name: string, payload: Record<string, unknown> = {}) => {
      const set = listeners.get(name);
      if (!set) return;
      for (const fn of [...set]) fn(payload);
    };

    const cap = {
      isNativePlatform: () => true,
      getPlatform: () => 'android',
      Plugins: {
        App: {
          getInfo: async () => ({ version, build: '1' }),
          exitApp: async () => {
            calls.exited += 1;
          },
          addListener: async (eventName: string, cb: (event: Record<string, unknown>) => void) => {
            if (!listeners.has(eventName)) listeners.set(eventName, new Set());
            listeners.get(eventName)!.add(cb);
            return {
              remove: async () => {
                listeners.get(eventName)?.delete(cb);
              },
            };
          },
        },
        Browser: {
          open: async ({ url }: { url: string }) => {
            calls.openedUrls.push(url);
          },
          close: async () => {
            calls.browserClosed += 1;
          },
        },
        SplashScreen: {
          hide: async () => {
            calls.splashHidden += 1;
          },
        },
        CapacitorUpdater: {
          notifyAppReady: async () => {
            calls.notifyAppReady += 1;
          },
          current: async () => ({ bundle: { id: 'builtin', version: 'builtin' }, native: version }),
          addListener: async () => ({ remove: async () => undefined }),
        },
      },
    };

    (window as unknown as Record<string, unknown>).Capacitor = cap;
    (window as unknown as Record<string, unknown>).__androidMock = { calls, emit };
  }, shellVersion);
}

test('@web-auth @android-surface Android 壳宿主识别、策略消费、游客入口与更新接口异常静默降级', async ({
  page,
  preview,
}) => {
  await installMockAndroidCapacitor(page, '1.0.0');
  await preview.scenario('android-update-error');

  const policyResponsePromise = page.waitForResponse(
    (res) => new URL(res.url()).pathname === '/api/client-policy'
  );
  const updateResponsePromise = page.waitForResponse(
    (res) => new URL(res.url()).pathname === '/api/client-update/android'
  );
  await page.goto('/characters');

  await expect(page.locator('html')).toHaveAttribute('data-surface', 'android');
  const nav = page.getByRole('navigation', { name: '主导航' });
  await expect(nav.getByRole('link')).toHaveCount(5);
  await expect(
    page.getByRole('button', { name: '查看 林间旅人 的详情', exact: true })
  ).toBeVisible();
  await expectMobileLayout(page);

  // 验证策略请求带 surface=android 与 X-Client-Surface: android；更新接口 500 时静默降级不阻塞业务。
  const policyResponse = await policyResponsePromise;
  expect(new URL(policyResponse.url()).searchParams.get('surface')).toBe('android');
  expect(policyResponse.request().headers()['x-client-surface']).toBe('android');

  const updateResponse = await updateResponsePromise;
  expect(updateResponse.status()).toBe(500);
  expect(updateResponse.request().headers()['x-client-surface']).toBe('android');
  await expect(page.getByRole('dialog', { name: /升级|新版本|更新/ })).toHaveCount(0);

  const mockCalls = await page.evaluate(
    () =>
      (
        window as unknown as {
          __androidMock: { calls: { notifyAppReady: number; splashHidden: number } };
        }
      ).__androidMock.calls
  );
  expect(mockCalls.notifyAppReady).toBeGreaterThanOrEqual(1);
  expect(mockCalls.splashHidden).toBeGreaterThanOrEqual(1);

  await page.getByRole('button', { name: '查看 林间旅人 的详情', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: '开始对话', exact: true }).click();
  const sheet = page.getByRole('dialog', { name: '注册后就能开始聊天' });
  await expect(sheet).toBeVisible();
  await expect(sheet.getByRole('button', { name: '先以游客身份聊聊' })).toBeVisible();
});

test('@web-auth @android-surface 壳强制升级弹窗不可关闭，点击立即下载通过 Browser 打开 R2 链接', async ({
  page,
  preview,
}) => {
  await installMockAndroidCapacitor(page, '1.0.0');
  await preview.scenario('android-shell-required');
  await page.goto('/characters');

  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading', { name: '需要升级客户端' })).toBeVisible({
    timeout: 12_000,
  });
  await expect(dialog.getByText('请升级至最新版客户端以继续使用。')).toBeVisible();
  await expect(dialog.getByRole('button', { name: '稍后再说' })).toHaveCount(0);
  await expectMobileLayout(page);

  await dialog.getByRole('button', { name: '立即下载' }).click();
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (window as unknown as { __androidMock: { calls: { openedUrls: string[] } } })
            .__androidMock.calls.openedUrls
      )
    )
    .toEqual(['https://dl.themijing.com/android/apk/prod/mijing-2.1.0.apk']);
});

test('@web-auth @android-surface 壳可选更新可关闭且 24h 内刷新不重复弹出，同时验证返回键与支付 Deep Link 回跳', async ({
  page,
  preview,
}) => {
  await installMockAndroidCapacitor(page, '1.0.0');
  await preview.scenario('android-shell-optional');
  await page.goto('/characters');

  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading', { name: '发现新版本' })).toBeVisible({
    timeout: 12_000,
  });
  await expect(dialog.getByText('优化启动速度与离线提示体验。')).toBeVisible();
  await dialog.getByRole('button', { name: '稍后再说' }).click();
  await expect(dialog).toHaveCount(0);

  // 刷新后应命中 24h 冷却，更新接口再次返回后仍不重复弹出可选升级提示。
  const reloadUpdatePromise = page.waitForResponse(
    (res) => new URL(res.url()).pathname === '/api/client-update/android'
  );
  await page.reload();
  await expect(
    page.getByRole('button', { name: '查看 林间旅人 的详情', exact: true })
  ).toBeVisible();
  const reloadUpdate = await reloadUpdatePromise;
  expect(reloadUpdate.status()).toBe(200);
  await expect(page.getByRole('heading', { name: '发现新版本' })).toHaveCount(0);

  // 根 Tab 按物理返回键弹出轻提示；再次触发退出。
  await page.evaluate(() => {
    (
      window as unknown as {
        __androidMock: { emit: (n: string, p?: Record<string, unknown>) => void };
      }
    ).__androidMock.emit('backButton');
  });
  await expect(page.getByText('再按一次退出秘境')).toBeVisible();

  // 收到 mijing://payment-return?order_id=... Deep Link 后导航至订单页。
  await page.evaluate(() => {
    (
      window as unknown as {
        __androidMock: { emit: (n: string, p?: Record<string, unknown>) => void };
      }
    ).__androidMock.emit('appUrlOpen', {
      url: 'mijing://payment-return?order_id=ord_preview_20261209',
    });
  });
  await expect(page).toHaveURL(/\/profile\/recharge\/ord_preview_20261209\?payment=returned$/);
});

test('@web-auth @android-surface @android-payment-flow Android 壳下单打开支付页、Deep Link 回跳确认到账并关闭浏览器', async ({
  page,
  preview,
}) => {
  await installMockAndroidCapacitor(page, '1.0.0');
  await preview.scenario('recharge-checkout');

  await page.goto('/profile/recharge');
  await expect(page.locator('html')).toHaveAttribute('data-surface', 'android');
  const cards = page.getByRole('radiogroup', { name: '选择星尘充值套餐' }).getByRole('radio');
  await cards.nth(1).click();

  const createResPromise = page.waitForResponse(
    (res) =>
      res.request().method() === 'POST' && new URL(res.url()).pathname === '/api/payment/orders'
  );
  // Android 端不弹 Telegram VPN 提示框，直接发起建单并通过 Capacitor Browser 打开桥接页。
  await page.getByRole('button', { name: '立即支付 ¥30', exact: true }).click();
  const created = (await (await createResPromise).json()).data as {
    order: { id: string };
    pay_url: string;
  };
  await expect(page).toHaveURL(
    new RegExp(`/profile/recharge/${created.order.id}\\?payment_started=1`)
  );
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (window as unknown as { __androidMock: { calls: { openedUrls: string[] } } })
            .__androidMock.calls.openedUrls
      )
    )
    .toContain(created.pay_url);

  // 模拟支付完成后经 mijing://payment-return Deep Link 唤回 App 并确认到账。
  await page.evaluate((orderId) => {
    (
      window as unknown as {
        __androidMock: { emit: (n: string, p?: Record<string, unknown>) => void };
      }
    ).__androidMock.emit('appUrlOpen', {
      url: `mijing://payment-return?order_id=${orderId}`,
    });
  }, created.order.id);
  await expect(page).toHaveURL(new RegExp(`/profile/recharge/${created.order.id}`));
  await expect(page.getByRole('heading', { name: '支付成功' })).toBeVisible({ timeout: 8_000 });
  await expect(page.getByText('星尘已到账', { exact: true })).toBeVisible();
  await expect(page.getByText('+21,600', { exact: true })).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (window as unknown as { __androidMock: { calls: { browserClosed: number } } })
            .__androidMock.calls.browserClosed
      )
    )
    .toBeGreaterThanOrEqual(1);
  await expectMobileLayout(page);
  await preview.screenshot('Android壳支付全链路-到账成功', { fullPage: false });
});

test('@web-auth @android-surface @android-telegram-login Android 壳 Telegram 登录浏览器交接、等待态与切回自动换票登录', async ({
  page,
  preview,
  request,
}) => {
  await installMockAndroidCapacitor(page, '1.0.0');
  await preview.scenario('android-telegram-handoff');

  const policyPromise = page.waitForResponse(
    (res) => new URL(res.url()).pathname === '/api/client-policy'
  );
  await page.goto('/profile');
  await expect(page.locator('html')).toHaveAttribute('data-surface', 'android');
  await expect(page.getByText('游客', { exact: true })).toBeVisible();

  // 确认 useAuthCapabilities() 走的是 surface=android 而非硬编码 web。
  const policyRes = await policyPromise;
  expect(new URL(policyRes.url()).searchParams.get('surface')).toBe('android');

  // 游客点击登录入口唤起登录抽屉，应展示「使用 Telegram 登录」按钮。
  await page.getByRole('button', { name: /登录/ }).first().click();
  const tgButton = page.getByRole('button', { name: '使用 Telegram 登录', exact: true });
  await expect(tgButton).toBeVisible();
  await tgButton.click();

  // 3 步提示弹窗包含 Android 专属「切回秘境 APP」指引。
  const hintDialog = page.getByRole('dialog', { name: '用 Telegram 登录' });
  await expect(hintDialog).toBeVisible();
  await expect(hintDialog.getByText(/在浏览器和 Telegram 里确认授权后切回秘境 APP/)).toBeVisible();
  await expectMobileLayout(page);

  // 点击「前往登录」走 mode=handoff，经 Capacitor Browser 打开回调同源 /bridge，弹窗切到等待态。
  const startPromise = page.waitForResponse(
    (res) =>
      res.request().method() === 'POST' &&
      new URL(res.url()).pathname === '/api/auth/telegram/start'
  );
  await hintDialog.getByRole('button', { name: '前往登录', exact: true }).click();
  const startRes = await startPromise;
  expect(startRes.status()).toBe(200);
  expect(startRes.request().postDataJSON()).toMatchObject({ mode: 'handoff' });

  await expect(page.getByRole('dialog', { name: '等待 Telegram 授权' })).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (window as unknown as { __androidMock: { calls: { openedUrls: string[] } } })
            .__androidMock.calls.openedUrls
      )
    )
    .toContain('https://api.stmini.new.tg/api/auth/telegram/bridge?t=preview-ticket');
  await expectMobileLayout(page);
  await preview.screenshot('Android壳TG登录-等待授权', { fullPage: false });

  // 未授权时点击「我已完成授权，继续登录」：返回 pending，保留等待态与清晰提示。
  await page.getByRole('button', { name: '我已完成授权，继续登录', exact: true }).click();
  await expect(page.getByText(/还没收到 Telegram 授权确认/)).toBeVisible();

  // 模拟外部浏览器完成 Telegram 授权后经 mijing://auth-return?status=ok 唤回 App，自动关闭浏览器并换票登录。
  const approveRes = await request.post(`${previewApiUrl}/api/auth/telegram/preview-approve`);
  expect(approveRes.ok()).toBeTruthy();
  await page.evaluate(() => {
    (
      window as unknown as {
        __androidMock: { emit: (n: string, p?: Record<string, unknown>) => void };
      }
    ).__androidMock.emit('appUrlOpen', { url: 'mijing://auth-return?status=ok' });
  });

  // 换票成功刷新后应脱离游客态，进入已登录的 Telegram 账号个人页。
  await expect(page.getByRole('button', { name: '退出登录 / 切换账号' })).toBeVisible({
    timeout: 10_000,
  });
  await expect(page.getByText('游客', { exact: true })).toHaveCount(0);
  await expectMobileLayout(page);
  await preview.screenshot('Android壳TG登录-已登录个人页', { fullPage: false });
});
