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

test('@web-auth 注册和找回密码在三行表单完成，验证码60秒后可重发', async ({ page, preview }) => {
  await preview.scenario('web-auth');
  await page.goto('/auth/login?returnTo=https%3A%2F%2Fexample.invalid');
  await page.getByRole('link', { name: '注册账号' }).click();
  await expect(page.getByRole('link', { name: '验证邮箱', exact: true })).toHaveCount(0);
  await expect(page.locator('form input')).toHaveCount(3);
  await page.getByLabel('邮箱', { exact: true }).fill('first@example.invalid');
  await page.getByLabel('密码', { exact: true }).fill('synthetic fixture password');
  await page.clock.install();
  await page.getByRole('button', { name: '获取验证码' }).click();
  await expect(page.getByRole('status')).toContainText('验证码请求已受理');
  await expect(page.getByRole('button', { name: /60s 后重发/ })).toBeDisabled();
  await page.clock.fastForward(59_000);
  await expect(page.getByRole('button', { name: /1s 后重发/ })).toBeDisabled();
  await page.clock.fastForward(1_000);
  await expect(page.getByRole('button', { name: '获取验证码' })).toBeEnabled();
  await page.getByLabel('邮箱验证码').fill('000000');
  await page.getByRole('button', { name: '注册账号', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('验证码不正确');
  await page.getByLabel('邮箱验证码').fill('123456');
  await expectMobileLayout(page);
  await preview.screenshot('Web邮箱注册三行表单', { fullPage: false });
  await page.getByRole('button', { name: '注册账号', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('注册成功');
  await page.getByRole('link', { name: '返回登录' }).click();
  await page.getByRole('link', { name: '忘记密码' }).click();
  await expect(page.locator('form input')).toHaveCount(3);
  await page.getByLabel('邮箱', { exact: true }).fill('first@example.invalid');
  await page.getByLabel('新密码').fill('new synthetic fixture password');
  await page.getByRole('button', { name: '获取验证码' }).click();
  await expect(page.getByRole('button', { name: /60s 后重发/ })).toBeDisabled();
  await page.getByLabel('邮箱验证码').fill('123456');
  await preview.screenshot('Web邮箱找回密码三行表单', { fullPage: false });
  await page.getByRole('button', { name: '修改密码', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('密码已更新');
  await expect(page).not.toHaveURL(/^https:\/\/example.invalid/);
});

test('@web-auth 邮件发送失败可重试且不显示发送成功，旧入口兼容新表单', async ({
  page,
  preview,
}) => {
  await preview.scenario('web-auth');
  await page.goto('/auth/verify-email');
  await expect(page.getByRole('heading', { name: '开启你的秘境' })).toBeVisible();
  await page.getByLabel('邮箱', { exact: true }).fill('unavailable@example.invalid');
  await page.getByRole('button', { name: '获取验证码' }).click();
  await expect(page.getByRole('alert')).toContainText('发送失败');
  await expect(page.getByRole('status')).toHaveCount(0);
  await expect(page.getByRole('button', { name: '获取验证码' })).toBeEnabled();
  await page.getByLabel('邮箱', { exact: true }).fill('first@example.invalid');
  await page.getByRole('button', { name: '获取验证码' }).click();
  await expect(page.getByRole('status')).toContainText('验证码请求已受理');
  await page.goto('/auth/reset');
  await expect(page.getByRole('heading', { name: '找回密码' })).toBeVisible();
  await expect(page.getByLabel('新密码')).toBeVisible();
});

test('@web-auth 邮件发送结果未知时显示错误并等待60秒，之后可以重新获取', async ({
  page,
  preview,
}) => {
  await preview.scenario('web-auth');
  await page.goto('/auth/register');
  await page.clock.install();
  await page.getByLabel('邮箱', { exact: true }).fill('uncertain@example.invalid');
  await page.getByRole('button', { name: '获取验证码' }).click();
  await expect(page.getByRole('alert')).toContainText('未成功确认');
  await expect(page.getByRole('status')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /60s 后重发/ })).toBeDisabled();
  await page.clock.fastForward(60_000);
  await expect(page.getByRole('button', { name: '获取验证码' })).toBeEnabled();
  await page.getByLabel('邮箱', { exact: true }).fill('first@example.invalid');
  await page.getByRole('button', { name: '获取验证码' }).click();
  await expect(page.getByRole('status')).toContainText('验证码请求已受理');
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
  await page.getByLabel('邮箱', { exact: true }).fill('first@example.invalid');
  await page.getByLabel('密码', { exact: true }).fill('synthetic fixture password');
  await page.getByRole('button', { name: '登录', exact: true }).click();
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
