import type { Page } from '@playwright/test';
import { test, expect, expectMobileLayout, type Preview } from './fixtures.js';

const BRIDGE_HTML =
  '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"></head><body><h1>正在前往支付宝</h1></body></html>';

async function routeBridge(page: Page): Promise<string[]> {
  const urls: string[] = [];
  await page.route('https://preview-pay.local/**', async (route) => {
    urls.push(route.request().url());
    await route.fulfill({
      status: 200,
      contentType: 'text/html; charset=utf-8',
      body: BRIDGE_HTML,
    });
  });
  return urls;
}

/** 在充值页选 ¥30 套餐、支付宝下单并到达桥接页，返回新订单号。 */
async function createAlipayOrder(page: Page, preview: Preview): Promise<string> {
  await page.goto('/profile/recharge');
  await page
    .getByRole('radiogroup', { name: '选择星尘充值套餐' })
    .getByRole('radio')
    .nth(1)
    .click();
  await expect(page.getByRole('radio', { name: '支付宝' })).toBeChecked();
  await page.getByRole('button', { name: '立即支付 ¥30', exact: true }).click();
  await page.getByRole('button', { name: '已确认网络，继续支付', exact: true }).click();
  await expect(page.getByRole('heading', { name: '正在前往支付宝' })).toBeVisible();
  return (await preview.state()).payment_flow.orders.at(-1)!.id;
}

test('@profile @recharge @payment-retry @layout 回到订单页仍未付：引导、换渠道与联系客服', async ({
  page,
  preview,
}) => {
  await preview.scenario('recharge-retry');
  await routeBridge(page);
  const orderId = await createAlipayOrder(page, preview);

  await page.goto(`/profile/recharge/${encodeURIComponent(orderId)}?payment=returned`);
  await expect(page.getByRole('heading', { name: '正在等待支付' })).toBeVisible();
  const guidance = page.getByRole('region', { name: '支付遇到问题' });
  await expect(guidance).toBeVisible();
  await expect(guidance.getByText('还没付成功？可以这样试试')).toBeVisible();
  await expect(guidance.getByText(/关闭全局模式（规则分流）或切换至亚洲节点/)).toBeVisible();
  // 30 分钟内已有一笔过期单 + 当前未付单 = 2 笔，出现客服入口。
  await expect(guidance.getByRole('link', { name: '联系客服' })).toHaveAttribute(
    'href',
    '/profile/support'
  );
  await expectMobileLayout(page);
  await preview.screenshot('支付引导-订单页未付引导', { fullPage: true });

  // 订单停在 pending：轮询不会把引导冲掉。
  await page.waitForTimeout(4_500);
  await expect(guidance).toBeVisible();

  await guidance.getByRole('button', { name: '换微信支付', exact: true }).click();
  await expect(page).toHaveURL(/\/profile\/recharge\?.*payment_type=wxpay/);
  await expect(page).toHaveURL(/plan=preview-credits-30/);
  await expect(page.getByRole('radio', { name: '微信' })).toBeChecked();
  await expect(page.getByRole('button', { name: '立即支付 ¥30', exact: true })).toBeEnabled();
  await expect(page.getByText('多次没付成功？换个支付方式，或让客服帮你看看')).toBeVisible();
  await expectMobileLayout(page);
  await preview.screenshot('支付引导-换微信后的充值页', { fullPage: false });
});

test('@profile @recharge @payment-retry @layout 同套餐同渠道再点支付：继续支付旧单或重新下单', async ({
  page,
  preview,
}) => {
  await preview.scenario('recharge-retry');
  const bridgeUrls = await routeBridge(page);
  const orderId = await createAlipayOrder(page, preview);
  const ordersBefore = (await preview.state()).payment_flow.orders.length;

  await page.goto('/profile/recharge');
  const cards = page.getByRole('radiogroup', { name: '选择星尘充值套餐' }).getByRole('radio');
  await cards.nth(1).click();
  await page.getByRole('button', { name: '立即支付 ¥30', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading', { name: '你有一笔订单还没付' })).toBeVisible();
  await expect(dialog.getByText(/支付宝 ¥30/)).toBeVisible();
  await expect(dialog).toHaveCSS('opacity', '1');
  await expectMobileLayout(page);
  await preview.screenshot('支付引导-继续支付弹窗', { fullPage: false });

  await dialog.getByRole('button', { name: '继续支付', exact: true }).click();
  await expect(page.getByRole('heading', { name: '正在前往支付宝' })).toBeVisible();
  expect((await preview.state()).payment_flow.orders.length).toBe(ordersBefore);
  expect(bridgeUrls.at(-1)).toBe(bridgeUrls[0]);
  expect(bridgeUrls.at(-1)).toContain(orderId);

  // 换成微信：不是同渠道，不弹继续支付，直接走原流程。
  await page.goto('/profile/recharge');
  await cards.nth(1).click();
  await page.getByRole('radio', { name: '支付宝' }).waitFor();
  const more = page.getByRole('button', { name: '更多支付方式' });
  if (await more.isVisible()) await more.click();
  await page.getByRole('radio', { name: '微信' }).click();
  await page.getByRole('button', { name: '立即支付 ¥30', exact: true }).click();
  await expect(
    page.getByRole('button', { name: '已确认网络，继续支付', exact: true })
  ).toBeVisible();
  await expect(page.getByRole('heading', { name: '你有一笔订单还没付' })).toHaveCount(0);
  await page.keyboard.press('Escape');

  // 同渠道选「重新下单」：照常过网络提示并新建订单。
  await page.getByRole('radio', { name: '支付宝' }).click();
  await page.getByRole('button', { name: '立即支付 ¥30', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: '重新下单', exact: true }).click();
  await page.getByRole('button', { name: '已确认网络，继续支付', exact: true }).click();
  await expect(page.getByRole('heading', { name: '正在前往支付宝' })).toBeVisible();
  expect((await preview.state()).payment_flow.orders.length).toBe(ordersBefore + 1);
});

test('@profile @recharge @payment-retry Android 关闭支付弹层后出现引导；过期单可联系客服', async ({
  page,
  preview,
}) => {
  await preview.scenario('recharge-retry');
  await routeBridge(page);
  const orderId = await createAlipayOrder(page, preview);

  // 模拟 Android：刚进订单页、支付弹层还盖在上面，此时不该出现引导。
  await page.goto('/profile/recharge');
  await page.evaluate((id) => {
    const key = Object.keys(sessionStorage).find(
      (k) => k.startsWith('st.replay.payment_open:') && k.endsWith(`:${id}`)
    );
    if (!key) throw new Error('missing stored payment');
    const record = JSON.parse(sessionStorage.getItem(key) ?? '{}');
    sessionStorage.setItem(key, JSON.stringify({ ...record, reopened_at: Date.now() + 60_000 }));
  }, orderId);
  await page.goto(`/profile/recharge/${encodeURIComponent(orderId)}`);
  await expect(page.getByRole('heading', { name: '正在等待支付' })).toBeVisible();
  const guidance = page.getByRole('region', { name: '支付遇到问题' });
  await expect(guidance).toHaveCount(0);

  await page.evaluate(() => window.dispatchEvent(new Event('st_android_payment_closed')));
  await expect(guidance).toBeVisible();

  await page.goto(`/profile/recharge/EP${'e'.repeat(30)}`);
  await expect(page.getByRole('heading', { name: '订单已过期' })).toBeVisible();
  await expect(page.getByRole('link', { name: '付款遇到问题？联系客服' })).toHaveAttribute(
    'href',
    '/profile/support'
  );
  await expectMobileLayout(page);
  await preview.screenshot('支付引导-过期单客服入口', { fullPage: false });
});
