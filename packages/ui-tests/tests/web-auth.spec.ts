import type { Page } from '@playwright/test';
import { test, expect, expectMobileLayout, chatPath } from './fixtures.js';

test('@web-auth 浏览器刷新根入口沿用已有对话落地页', async ({ page }) => {
  await page.goto('/chats');
  await expect(page.getByRole('link', { name: /继续与 .+ 的对话/ }).first()).toBeVisible();
  await page.goto('/');
  await expect(page).toHaveURL(/\/chats$/);
  await expect(
    page
      .getByRole('navigation', { name: '主导航' })
      .getByRole('link', { name: '对话', exact: true })
  ).toHaveAttribute('aria-current', 'page');
});

/** 验证码登录：输邮箱 → 获取验证码 → 6 格填 123456（fixture 的正确码），成功后整页跳回。 */
async function codeLogin(page: Page, email: string) {
  await page.getByLabel('邮箱', { exact: true }).fill(email);
  await page.getByRole('button', { name: '获取验证码' }).click();
  await expect(page.getByText('验证码已发到')).toBeVisible();
  await page.getByLabel('验证码', { exact: true }).fill('123456');
  await expect(page.getByRole('button', { name: '获取验证码' })).toHaveCount(0);
  await page.waitForLoadState('load');
}

const PRIVATE_READS = [
  '/api/v1/conversations',
  '/api/wallet/balance',
  '/api/vip/status',
  '/api/users/onboarding',
  '/api/growth/prompts',
  '/api/notifications/unread-count',
];

test('@web-auth 游客直接逛：公开内容能看，我的/对话是游客版，私人接口一个不发', async ({
  page,
  preview,
}) => {
  await preview.scenario('web-auth');
  await page.goto('/characters');
  await expect(page).toHaveURL(/\/characters$/);
  await expect(page.getByRole('heading', { name: '登录 / 注册' })).toHaveCount(0);
  const nav = page.getByRole('navigation', { name: '主导航' });
  await expect(nav.getByRole('link', { name: '我的', exact: true })).toBeVisible();
  await expectMobileLayout(page);
  await preview.screenshot('Web游客大厅', { fullPage: false });

  await nav.getByRole('link', { name: '我的', exact: true }).click();
  await expect(page.getByText('游客', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: '退出登录 / 切换账号' })).toHaveCount(0);
  await preview.screenshot('Web游客我的', { fullPage: false });
  await nav.getByRole('link', { name: '对话', exact: true }).click();
  await expect(page.getByText('还没有对话')).toBeVisible();
  await page.goto('/profile/orders');
  await expect(page.getByText('登录后查看', { exact: true })).toBeVisible();

  const paths = (await preview.state()).requests.map((request) => request.path);
  for (const path of PRIVATE_READS)
    expect(
      paths.filter((item) => item.startsWith(path)),
      path
    ).toEqual([]);
});

test('@web-auth 游客点开始对话弹登录抽屉，返回键只关抽屉不离开页面', async ({ page, preview }) => {
  await preview.scenario('web-auth');
  await page.goto('/characters');
  await page.getByRole('button', { name: '查看 林间旅人 的详情', exact: true }).click();
  const start = page.getByRole('dialog').getByRole('button', { name: '开始对话', exact: true });
  await expect(start).toBeEnabled();
  await start.click();
  const sheet = page.getByRole('dialog', { name: '注册后就能开始聊天' });
  await expect(sheet).toBeVisible();
  await expect(sheet.getByRole('button', { name: '获取验证码' })).toBeInViewport();
  await page.waitForTimeout(400);
  await expect(page).toHaveURL(/\/characters/);
  await expectMobileLayout(page);
  await preview.screenshot('Web游客开始对话弹登录', { fullPage: false });
  await page.goBack();
  await expect(sheet).toHaveCount(0);
  await expect(page).toHaveURL(/\/characters/);
  await expect(start).toBeVisible();
});

test('@web-auth 验证码登录：错码可重输，成功回原页；退出后留在我的变游客，其他标签页同步', async ({
  page,
  preview,
}) => {
  await preview.scenario('web-auth');
  await page.goto('/profile');
  await page.getByRole('button', { name: '登录 / 注册' }).click();
  await expect(page.getByRole('dialog', { name: '登录 / 注册' })).toBeVisible();
  await page.getByLabel('邮箱', { exact: true }).fill('first');
  await page.getByRole('button', { name: '@qq.com' }).click();
  await expect(page.getByLabel('邮箱', { exact: true })).toHaveValue('first@qq.com');
  await page.getByLabel('邮箱', { exact: true }).fill('first@example.invalid');
  await page.clock.install();
  await page.getByRole('button', { name: '获取验证码' }).click();
  await expect(page.getByText('验证码已发到')).toBeVisible();
  await expect(page.getByRole('button', { name: '60 秒后可重发' })).toBeDisabled();
  await page.getByLabel('验证码', { exact: true }).fill('000000');
  await expect(page.getByRole('alert')).toContainText('不正确');
  await preview.screenshot('Web验证码登录错码', { fullPage: false });
  await page.clock.fastForward(60_000);
  await expect(page.getByRole('button', { name: '重新发送' })).toBeEnabled();
  await page.getByLabel('验证码', { exact: true }).fill('123456');
  await expect(page.getByRole('button', { name: '退出登录 / 切换账号' })).toBeVisible();
  await expect(page).toHaveURL(/\/profile$/);
  const balance = page
    .getByRole('region', { name: '我的星尘' })
    .getByText('3,000', { exact: true });
  await expect(balance).toBeVisible();

  const otherTab = await page.context().newPage();
  await otherTab.goto(new URL('/profile', page.url()).href);
  await expect(otherTab.getByRole('button', { name: '退出登录 / 切换账号' })).toBeVisible();
  await page.getByRole('button', { name: '退出登录 / 切换账号' }).click();
  await expect(page).toHaveURL(/\/profile$/);
  await expect(page.getByText('游客', { exact: true })).toBeVisible();
  await expect(otherTab.getByText('游客', { exact: true })).toBeVisible();
  await otherTab.close();
});

test('@web-auth 用密码登录，并在我的里设置密码（至少6位、字母数字都要有）', async ({
  page,
  preview,
}) => {
  await preview.scenario('web-auth');
  await page.goto('/auth/login?returnTo=%2Fprofile');
  await page.getByRole('button', { name: '用密码登录' }).click();
  await page.getByLabel('邮箱', { exact: true }).fill('first@example.invalid');
  await page.getByLabel('密码', { exact: true }).fill('incorrect1');
  await page.getByRole('button', { name: '登录', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('不正确');
  await page.getByLabel('密码', { exact: true }).fill('abc123');
  await page.getByRole('button', { name: '登录', exact: true }).click();
  await expect(page).toHaveURL(/\/profile$/);
  await page.getByRole('button', { name: '设置密码' }).click();
  const save = page.getByRole('button', { name: '保存' });
  await page.getByLabel('新密码').fill('abcdef');
  await expect(save).toBeDisabled();
  await page.getByLabel('新密码').fill('abc12');
  await expect(save).toBeDisabled();
  await page.getByLabel('新密码').fill('abc123');
  await expectMobileLayout(page);
  await preview.screenshot('Web设置密码', { fullPage: false });
  await save.click();
  await expect(page.getByRole('heading', { name: '密码已设置' })).toBeVisible();
});

test('@web-auth Telegram 启动需先验签，失效身份不展示私人内容或邮箱登录', async ({
  page,
  preview,
}) => {
  await preview.scenario('web-auth');
  await page.goto('/profile#tgWebAppData=synthetic-invalid-launch');
  await expect(page.getByRole('alert')).toContainText('Telegram 登录已失效');
  await expect(page.getByText('游客', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: '登录 / 注册' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: '退出登录 / 切换账号' })).toHaveCount(0);
  expect(
    (await preview.state()).requests.filter((request) => request.path !== '/api/auth/session')
  ).toEqual([]);
});

test('@web-auth 邮箱切换账号不复用上一账号的聊天本机背景', async ({ page, preview }) => {
  await preview.scenario('web-auth');
  const login = async (email: string) => {
    await page.goto('/auth/login');
    await codeLogin(page, email);
    await expect(page).not.toHaveURL(/\/auth\/login/);
    await page.goto(chatPath);
    await page.getByRole('button', { name: '工具箱', exact: true }).click();
    await page.getByRole('button', { name: '界面设置', exact: true }).click();
  };
  const logout = async () => {
    await page.goto('/profile');
    await page.getByRole('button', { name: '退出登录 / 切换账号' }).click();
    await expect(page.getByText('游客', { exact: true })).toBeVisible();
  };
  await login('first@example.invalid');
  await page.getByRole('button', { name: '用角色封面' }).click();
  await expect(page.getByTestId('chat-background')).toBeVisible();
  await logout();
  await login('second@example.invalid');
  await expect(page.getByTestId('chat-background')).toHaveCount(0);
  await logout();
  await login('first@example.invalid');
  await expect(page.getByTestId('chat-background')).toBeVisible();
});

test('@web-auth 验证码发不出去时提示错误、停在邮箱步，旧入口都是同一个登录页', async ({
  page,
  preview,
}) => {
  await preview.scenario('web-auth');
  for (const route of ['/auth/register', '/auth/forgot', '/auth/reset', '/auth/verify-email']) {
    await page.goto(route);
    await expect(page.getByRole('heading', { name: '登录 / 注册' })).toBeVisible();
  }
  await page.getByLabel('邮箱', { exact: true }).fill('unavailable@example.invalid');
  await page.getByRole('button', { name: '获取验证码' }).click();
  await expect(page.getByRole('alert')).toContainText('发送失败');
  await expect(page.getByText('验证码已发到')).toHaveCount(0);
  await page.getByLabel('邮箱', { exact: true }).fill('first@example.invalid');
  await page.getByRole('button', { name: '获取验证码' }).click();
  await expect(page.getByText('验证码已发到')).toBeVisible();
});

test('@web-auth @surface-policy 策略按身份收敛我的页入群与邀请入口（Telegram 展示，邮箱隐藏且不教人改用 Telegram 登录）', async ({
  page,
  preview,
}) => {
  await preview.scenario('standard');
  await page.goto('/profile');
  await expect(page.getByRole('button', { name: /官方社群/ })).toBeVisible();
  await expect(page.getByText(/需要 Telegram 账号/)).toHaveCount(0);

  await preview.scenario('web-auth');
  await page.goto('/auth/login?returnTo=%2Fprofile');
  await codeLogin(page, 'first@example.invalid');
  await expect(page).toHaveURL(/\/profile$/);
  await expect(page.getByRole('link', { name: /联系客服/ })).toBeVisible();
  // Web 的 Telegram 登录可能关着，「我的」页不再提示「退出后用 Telegram 登录」。
  await expect(page.getByText(/Telegram/)).toHaveCount(0);
  await expect(page).toHaveTitle('我的 · 秘境');
  await expect(page.getByRole('link', { name: /邀请有礼/ })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /官方社群/ })).toHaveCount(0);
  const paths = (await preview.state()).requests.map((r) => r.path);
  expect(paths).not.toContain('/api/invite/entry-status');
  expect(paths).not.toContain('/api/community/entry');
});

test('@web-auth @surface-policy 动态 TabBar 裁剪与路由守卫（redirect 与 placeholder）', async ({
  page,
  preview,
}) => {
  await preview.scenario('web-policy-custom');
  await page.goto('/characters');
  const nav = page.getByRole('navigation', { name: '主导航' });
  await expect(nav.getByRole('link')).toHaveCount(3);
  await expect(nav.getByRole('link', { name: '对话', exact: true })).toBeVisible();
  await expect(nav.getByRole('link', { name: '秘境', exact: true })).toHaveAttribute(
    'aria-current',
    'page'
  );
  await expect(nav.getByRole('link', { name: '我的', exact: true })).toBeVisible();
  await expect(nav.getByRole('link', { name: '小说', exact: true })).toHaveCount(0);
  await expect(nav.getByRole('link', { name: '剧场', exact: true })).toHaveCount(0);
  await expect(nav.getByRole('link', { name: '创作', exact: true })).toHaveCount(0);
  await expectMobileLayout(page);

  await page.goto('/dramas');
  await expect(page).toHaveURL(/\/characters$/);

  await page.goto('/creation');
  await expect(page.getByText('创作空间暂未在当前端开放')).toBeVisible();
  await page.getByRole('link', { name: '返回秘境' }).click();
  await expect(page).toHaveURL(/\/characters$/);
});
