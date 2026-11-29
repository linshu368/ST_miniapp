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

test('@web-auth 网页匿名直链进入登录，错误登录保留重试，成功后回原页并能退出', async ({
  page,
  preview,
}) => {
  await preview.scenario('web-auth');
  await page.goto('/profile');
  await expect(page.getByRole('heading', { name: '欢迎回到秘境' })).toBeVisible();
  await expect(page).toHaveURL(/\/auth\/login\?returnTo=/);
  await preview.screenshot('Web邮箱登录', { fullPage: false });
  await page.getByLabel('邮箱', { exact: true }).fill('first@example.invalid');
  await page.getByLabel('密码', { exact: true }).fill('incorrect fixture password');
  await page.getByRole('button', { name: '登录', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('不正确');
  await page.getByLabel('密码', { exact: true }).fill('synthetic fixture password');
  await page.getByRole('button', { name: '登录', exact: true }).click();
  await expect(page).toHaveURL(/\/profile$/);
  await expect(page.getByRole('button', { name: '退出登录 / 切换账号' })).toBeVisible();
  await expectMobileLayout(page);
  const balance = page
    .getByRole('region', { name: '我的星尘' })
    .getByText('3,000', { exact: true });
  await expect(balance).toBeVisible();
  expect(await balance.evaluate((node) => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
  await preview.screenshot('Web邮箱账号个人中心', { fullPage: false });
  const otherTab = await page.context().newPage();
  await otherTab.goto(new URL('/profile', page.url()).href);
  await expect(otherTab.getByRole('button', { name: '退出登录 / 切换账号' })).toBeVisible();
  await page.getByRole('button', { name: '退出登录 / 切换账号' }).click();
  await expect(page.getByRole('heading', { name: '欢迎回到秘境' })).toBeVisible();
  await expect(otherTab.getByRole('heading', { name: '欢迎回到秘境' })).toBeVisible();
  await otherTab.close();
  await page.goto('/profile/orders');
  await expect(page.getByRole('heading', { name: '欢迎回到秘境' })).toBeVisible();
});

test('@web-auth Telegram 启动需先验签，失效身份不展示私人内容或邮箱登录', async ({
  page,
  preview,
}) => {
  await preview.scenario('web-auth');
  await page.goto('/profile#tgWebAppData=synthetic-invalid-launch');
  await expect(page.getByRole('alert')).toContainText('Telegram 登录已失效');
  await expect(page.getByRole('heading', { name: '欢迎回到秘境' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: '退出登录 / 切换账号' })).toHaveCount(0);
  expect(
    (await preview.state()).requests.filter((request) => request.path !== '/api/auth/session')
  ).toEqual([]);
});

test('@web-auth 邮箱切换账号不复用上一账号的聊天本机背景', async ({ page, preview }) => {
  await preview.scenario('web-auth');
  const login = async (email: string) => {
    await page.getByLabel('邮箱', { exact: true }).fill(email);
    await page.getByLabel('密码', { exact: true }).fill('synthetic fixture password');
    await page.getByRole('button', { name: '登录', exact: true }).click();
    await expect(page).not.toHaveURL(/\/auth\/login/);
    await page.goto(chatPath);
    await page.getByRole('button', { name: '工具箱', exact: true }).click();
    await page.getByRole('button', { name: '界面设置', exact: true }).click();
  };
  const logout = async () => {
    await page.goto('/profile');
    await page.getByRole('button', { name: '退出登录 / 切换账号' }).click();
    await expect(page.getByRole('heading', { name: '欢迎回到秘境' })).toBeVisible();
  };
  await page.goto('/auth/login');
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

test('@web-auth 注册验证和密码恢复表单可达，外站 returnTo 不被采用', async ({ page, preview }) => {
  await preview.scenario('web-auth');
  await page.goto('/auth/login?returnTo=https%3A%2F%2Fexample.invalid');
  await page.getByRole('link', { name: '注册账号' }).click();
  await page.getByLabel('邮箱', { exact: true }).fill('first@example.invalid');
  await page.getByLabel('密码', { exact: true }).fill('synthetic fixture password');
  await page.getByRole('button', { name: '注册并发送验证码' }).click();
  await expect(page.getByRole('status')).toContainText('验证码已发送');
  await page.getByRole('link', { name: '验证邮箱', exact: true }).click();
  await expect(page.getByRole('heading', { name: '验证邮箱' })).toBeVisible();
  await expectMobileLayout(page);
  await page.getByRole('link', { name: '返回登录' }).click();
  await page.getByRole('link', { name: '忘记密码' }).click();
  await expect(page.getByRole('heading', { name: '找回密码' })).toBeVisible();
  await page.getByRole('link', { name: '已有验证码' }).click();
  await expect(page.getByLabel('新密码')).toBeVisible();
  await expect(page).not.toHaveURL(/^https:\/\/example.invalid/);
});
