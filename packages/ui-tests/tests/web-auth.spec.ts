import type { Page } from '@playwright/test';
import { test, expect, expectMobileLayout, chatPath, sendChat } from './fixtures.js';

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

test('@web-auth 游客先聊 5 轮：选游客直接进对话，第 6 句被拦，注册后在原对话自动发出', async ({
  page,
  preview,
}) => {
  await preview.scenario('web-auth');
  await page.goto('/characters');
  await page.getByRole('button', { name: '查看 林间旅人 的详情', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: '开始对话', exact: true }).click();
  const sheet = page.getByRole('dialog', { name: '注册后就能开始聊天' });
  // 抽屉升起后，游客入口不用滚动就能看到。
  await expect(sheet.getByRole('button', { name: '先以游客身份聊聊' })).toBeInViewport();
  await page.waitForTimeout(400);
  await expectMobileLayout(page);
  await preview.screenshot('Web游客开始对话带游客选项', { fullPage: false });
  await sheet.getByRole('button', { name: '先以游客身份聊聊' }).click();
  await expect(sheet).toHaveCount(0);
  await expect(page).toHaveURL(/\/chat\/.+session=/);
  const input = page.getByRole('textbox', { name: '输入消息' });
  await expect(input).toBeEnabled();
  // 游客：思考开关不显示，引擎固定显示畅聊。
  await expect(page.getByRole('button', { name: /深度思考/ })).toHaveCount(0);
  await expect(page.getByText('畅聊引擎')).toBeVisible();

  const sends = async () =>
    (await preview.state()).requests.filter(
      (item) => item.method === 'POST' && item.path.endsWith('/messages')
    ).length;
  for (let turn = 1; turn <= 5; turn += 1) {
    await sendChat(page, `游客第 ${turn} 句`);
    await expect.poll(sends).toBe(turn);
    await expect(page.getByRole('button', { name: '发送', exact: true })).toBeVisible();
  }
  // 5 轮内一次都没弹注册。
  await expect(page.getByRole('dialog', { name: /注册|已经聊了/ })).toHaveCount(0);
  // 「对话」页能看到游客自己聊过的对话，再回到原对话。
  const chatUrl = page.url();
  await page.goto('/chats');
  await expect(page.getByText('林间旅人', { exact: true }).first()).toBeVisible();
  await expect(page.getByText('还没有对话')).toHaveCount(0);
  await page.goto(chatUrl);
  await expect(input).toBeEnabled();
  await input.fill('游客第 6 句');
  await page.getByRole('button', { name: '发送', exact: true }).click();
  const limit = page.getByRole('dialog', { name: '已经聊了 5 轮' });
  await expect(limit).toBeVisible();
  // 每轮结束重读了会话，第 6 句在本地就拦下，没有发出去。
  expect(await sends()).toBe(5);
  await expect(limit.getByRole('button', { name: '先以游客身份聊聊' })).toHaveCount(0);
  // 抽屉开着时背后的页面不在无障碍树里，直接看输入框本身。
  await expect(page.locator('textarea[aria-label="输入消息"]')).toHaveValue('游客第 6 句');
  await expectMobileLayout(page);
  await preview.screenshot('Web游客聊满5轮', { fullPage: false });

  // 游客阶段不读模型目录、钱包等账号接口。
  const guestPaths = (await preview.state()).requests.map((item) => item.path);
  for (const path of ['/api/v1/models/config', '/api/wallet/balance', '/api/vip/status'])
    expect(
      guestPaths.filter((item) => item.startsWith(path)),
      path
    ).toEqual([]);

  // 注册（验证码登录）后整页回到原对话，第 6 句自动发出一次。
  await codeLogin(page, 'first@example.invalid');
  await expect(page).toHaveURL(chatUrl);
  await expect(page.getByText('游客第 6 句').first()).toBeVisible();
  await expect.poll(sends).toBe(6);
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
  await expect(page.getByRole('link', { name: /人工支持/ })).toBeVisible();
  // Web 的 Telegram 登录可能关着，「我的」页不再提示「退出后用 Telegram 登录」。
  await expect(page.getByText(/Telegram/)).toHaveCount(0);
  await expect(page).toHaveTitle('我的 · 秘境');
  await expect(page.getByRole('link', { name: /邀请有礼/ })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /官方社群/ })).toHaveCount(0);
  const paths = (await preview.state()).requests.map((r) => r.path);
  expect(paths).not.toContain('/api/invite/entry-status');
  expect(paths).not.toContain('/api/bio-link/check');
  expect(paths).not.toContain('/api/bio-link/claim');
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

test('@web-auth @cors-preflight 跨源 Cookie GET 走 CORS Simple Request 零 OPTIONS 预检，POST 写操作保留追踪头', async ({
  page,
  preview,
}) => {
  await preview.scenario('standard');
  const observedGets: { path: string; requestId: string | null; surface: string | null }[] = [];
  const observedCheckinPosts: { requestId: string | null; surface: string | null }[] = [];
  page.on('request', (req) => {
    const url = new URL(req.url());
    if (!url.pathname.startsWith('/api/')) return;
    if (req.method() === 'GET') {
      observedGets.push({
        path: url.pathname,
        requestId: req.headers()['x-request-id'] ?? null,
        surface: req.headers()['x-client-surface'] ?? null,
      });
    } else if (req.method() === 'POST' && url.pathname === '/api/wallet/checkin') {
      observedCheckinPosts.push({
        requestId: req.headers()['x-request-id'] ?? null,
        surface: req.headers()['x-client-surface'] ?? null,
      });
    }
  });

  await page.goto('/chats');
  await expect(page.getByRole('link', { name: /继续与 .+ 的对话/ }).first()).toBeVisible();
  await page.goto('/profile');
  const checkinButton = page.getByRole('button', { name: /每日签到|立即签到|签到/ }).first();
  await expect(checkinButton).toBeVisible();
  // /api/vip/status 在 /profile 上走 background 优先级，等待其真实发出后再断言
  await expect.poll(() => observedGets.some((item) => item.path === '/api/vip/status')).toBe(true);

  const beforePostState = await preview.state();
  const simpleGetPaths = [
    '/api/auth/session',
    '/api/v1/conversations/groups',
    '/api/wallet/balance',
    '/api/vip/status',
  ];
  for (const targetPath of simpleGetPaths) {
    expect(
      beforePostState.preflights.filter((p) => p === targetPath),
      `${targetPath} 不应触发 OPTIONS 预检`
    ).toEqual([]);
    const matchingGets = observedGets.filter((item) => item.path === targetPath);
    expect(matchingGets.length, `${targetPath} 应已发起真实 GET`).toBeGreaterThan(0);
    for (const item of matchingGets) {
      expect(item.requestId, `${targetPath} 不应携带 X-Request-Id`).toBeNull();
      expect(item.surface, `${targetPath} 不应携带 X-Client-Surface`).toBeNull();
    }
  }

  // POST 写操作仍正常成功并携带 X-Request-Id / X-Client-Surface
  await checkinButton.click();
  await expect.poll(() => observedCheckinPosts.length).toBeGreaterThan(0);
  expect(observedCheckinPosts[0]?.requestId).toBeTruthy();
  expect(observedCheckinPosts[0]?.surface).toBeTruthy();
});

test('@cors-preflight 非 HTTPS 本地 Telegram 启动不调用 miniapp-session 换票，安全沿用 X-Init-Data', async ({
  page,
  preview,
}) => {
  await preview.scenario('standard');
  const syntheticInitData = `user=${encodeURIComponent(JSON.stringify({ id: 10001, first_name: 'Alice' }))}&hash=fixture`;
  await page.goto(`/chats#tgWebAppData=${encodeURIComponent(syntheticInitData)}`);
  await expect(page.getByRole('link', { name: /继续与 .+ 的对话/ }).first()).toBeVisible();

  const state = await preview.state();
  expect(
    state.requests.filter((r) => r.path === '/api/auth/telegram/miniapp-session'),
    '非 HTTPS 来源不应发起 miniapp-session 换票'
  ).toEqual([]);
  const storedUid = await page.evaluate(() => localStorage.getItem('st_tg_cookie_uid'));
  expect(storedUid).toBeNull();
});
