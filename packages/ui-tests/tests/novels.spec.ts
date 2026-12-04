import type { Page } from '@playwright/test';
import { previewApiUrl, test, expect, expectMobileLayout } from './fixtures.js';

// 小说：数据全部来自 fixtures/novels.ts 的虚构书目（40 部）。
// novels 场景：「魔域护法」「白塔之下」已喜欢，「长夜无灯」读到第 2 章。
const mainNav = (page: Page) => page.getByRole('navigation', { name: '主导航', exact: true });
const row = (page: Page, title: string) => page.getByRole('group', { name: title, exact: true });
const libraryList = (page: Page) => page.getByLabel(/^(免费畅读|人气精选)列表$/);
const sectionTab = (page: Page, name: '小说' | '影像') =>
  page.getByRole('navigation', { name: '小说与影像' }).getByRole('link', { name, exact: true });
const zone = (page: Page, name: '免费畅读' | '人气精选') =>
  page.getByRole('group', { name: '小说专区' }).getByRole('button', { name, exact: true });

async function openNovels(page: Page) {
  await page.goto('/novels');
  await expect(sectionTab(page, '小说')).toHaveAttribute('aria-current', 'page');
  await expect(libraryList(page)).toBeVisible({ timeout: 60_000 });
}

async function search(page: Page, text: string) {
  await page.getByRole('searchbox', { name: '搜索小说' }).fill(text);
  await expect(page.getByLabel('搜索结果')).toBeVisible();
}

test('@novels @layout 底栏小说位：继续阅读、不放热门榜、喜欢即点即变', async ({
  page,
  preview,
}) => {
  await preview.scenario('novels');
  await openNovels(page);
  await expect(mainNav(page).getByRole('link', { name: '小说', exact: true })).toHaveAttribute(
    'aria-current',
    'page'
  );
  await expect(page.getByRole('button', { name: /继续阅读 · 长夜无灯/ })).toBeVisible();

  // 热门榜全是付费书，会让人以为小说都要花钱，所以书库不放热门榜
  await expect(page.getByRole('region', { name: '热门榜' })).toHaveCount(0);
  await expect(zone(page, '免费畅读')).toHaveAttribute('aria-pressed', 'true');
  await expectMobileLayout(page);
  await preview.screenshot('小说-列表', { fullPage: false });

  await search(page, '潮汐之间');
  const like = row(page, '潮汐之间').getByRole('button', { name: '喜欢', exact: true });
  const before = Number(await like.innerText());
  await like.click();
  const liked = row(page, '潮汐之间').getByRole('button', { name: '取消喜欢', exact: true });
  await expect(liked).toHaveText(String(before + 1));
  await expect(page.getByText('已喜欢，收进「创作 › 收藏」')).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0); // 点爱心不进详情
});

test('@novels 全部标签按分类选，选完面板收起、列表只剩该标签', async ({ page, preview }) => {
  await preview.scenario('novels');
  await openNovels(page);
  await page.getByRole('button', { name: '全部标签' }).click();
  const sheet = page.getByRole('dialog', { name: '全部标签' });
  await expect(sheet.getByText('题材与世界观')).toBeVisible();
  // 「穿越」不在横条的高频标签里，选完会以可取消的小块出现在横条上
  await sheet.getByRole('button', { name: '穿越', exact: true }).click();
  await expect(sheet).toHaveCount(0);
  await expect(page.getByRole('button', { name: '取消标签 穿越' })).toBeVisible();
  const rows = libraryList(page).getByRole('group');
  // 等新列表替换旧列表，再逐行核对
  await expect
    .poll(async () => {
      const texts = await rows.allInnerTexts();
      return texts.length > 0 && texts.every((text) => text.includes('穿越'));
    })
    .toBe(true);
});

test('@novels 翻到深处换标签：停在列表开头而不是页面顶部；读完返回标签还在', async ({
  page,
  preview,
}) => {
  await preview.scenario('novels');
  await openNovels(page);
  // 人气精选是全部书，列表够长才翻得到深处
  await zone(page, '人气精选').click();
  await expect(page.getByLabel('人气精选列表')).toBeVisible();
  await page.mouse.wheel(0, 2400);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(1500);
  // 标签条吸在顶栏下，深处也能直接点
  await page.getByRole('button', { name: '纯爱', exact: true }).click();
  await expect(page.getByRole('group', { name: '小说专区' })).toBeInViewport();
  expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(100);

  const rows = page.getByLabel('人气精选列表').getByRole('group');
  await expect
    .poll(async () => (await rows.allInnerTexts()).every((text) => text.includes('纯爱')))
    .toBe(true);
  await rows.first().getByRole('button').first().click();
  await page
    .getByRole('dialog', { name: '小说详情' })
    .getByRole('button', { name: '开始阅读' })
    .click();
  await expect(page).toHaveURL(/\/read/);
  await page.goBack();
  await expect(page.getByRole('button', { name: '纯爱', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true'
  );
  await expect(zone(page, '人气精选')).toHaveAttribute('aria-pressed', 'true');
});

test('@novels 专区：默认免费畅读里没有付费书，人气精选才有；搜索搜全库', async ({
  page,
  preview,
}) => {
  await preview.scenario('novels');
  await openNovels(page);
  // 付费书 = 喜欢数到 999；免费畅读里每一行都要低于它
  const likeCounts = async (label: string) =>
    (await page.getByLabel(label).getByRole('button', { name: /喜欢/ }).allInnerTexts()).map(
      (text) => Number(text.replace(/\D/g, ''))
    );
  await expect.poll(async () => (await likeCounts('免费畅读列表')).length).toBeGreaterThan(5);
  expect((await likeCounts('免费畅读列表')).every((count) => count < 999)).toBe(true);

  await zone(page, '人气精选').click();
  await expect
    .poll(async () => (await likeCounts('人气精选列表')).some((count) => count >= 999))
    .toBe(true);

  await zone(page, '免费畅读').click();
  await search(page, '山海未眠');
  await expect(row(page, '山海未眠')).toBeVisible();
});

test('@novels 长篇目录：剧集式数字格子，分段切到后面直接开读那一章', async ({ page, preview }) => {
  test.setTimeout(90_000);
  await preview.scenario('novels');
  await openNovels(page);
  await search(page, '山海未眠');
  await row(page, '山海未眠').getByRole('button').first().click();
  const detail = page.getByRole('dialog', { name: '小说详情' });
  await detail.getByRole('button', { name: '目录 · 共 186 章' }).click();

  const ranges = detail.getByRole('group', { name: '章节分段' });
  await expect(ranges.getByRole('button')).toHaveCount(4);
  await expect(ranges.getByRole('button', { name: '1-50' })).toHaveAttribute(
    'aria-pressed',
    'true'
  );
  await expect(detail.getByRole('button', { name: '第 50 章', exact: true })).toBeVisible();
  await expectMobileLayout(page);
  await preview.screenshot('小说-长篇目录格子', { fullPage: false });

  await ranges.getByRole('button', { name: '151-186' }).click();
  await expect(detail.getByRole('button', { name: '第 50 章', exact: true })).toHaveCount(0);
  await detail.getByRole('button', { name: '第 160 章', exact: true }).click();
  await expect(page).toHaveURL(/\/read\?chapter=160/);
  await expect(page.getByRole('heading', { name: '第 160 章' }).first()).toBeVisible({
    timeout: 60_000,
  });
});

test('@novels 详情 → 阅读 → 设置切翻页 → 翻页 → 目录跳章 → 返回列表不弹详情、再打开显示进度', async ({
  page,
  preview,
}) => {
  test.setTimeout(120_000);
  await preview.scenario('novels');
  await openNovels(page);
  await search(page, '她的第七封信');
  await row(page, '她的第七封信').getByRole('button').first().click();
  const detail = page.getByRole('dialog', { name: '小说详情' });
  await expect(detail.getByText('简介')).toBeVisible();
  await expect(detail.getByRole('button', { name: '目录 · 共 4 章' })).toBeVisible();
  await detail.getByRole('button', { name: '开始阅读' }).click();
  await expect(page).toHaveURL(/\/novels\/[^/]+\/read/);
  await expect(page.getByRole('heading', { name: '第 1 章' }).first()).toBeVisible({
    timeout: 60_000,
  });

  const footer = page.locator('footer');
  await footer.getByRole('button', { name: '设置' }).click();
  const settings = page.getByRole('dialog', { name: '阅读设置' });
  await expect(settings.getByRole('button', { name: '上下滚动' })).toHaveAttribute(
    'aria-pressed',
    'true'
  );
  await settings.getByRole('button', { name: '字号增大' }).click();
  await expect(settings.getByText('19', { exact: true })).toBeVisible();
  await settings.getByRole('button', { name: '左右翻页' }).click();
  await page.keyboard.press('Escape'); // 返回键 / Esc 先关面板
  await expect(settings).toHaveCount(0);
  await expect(page.getByText(/^1 \/ \d+$/)).toBeVisible();

  const viewport = page.viewportSize()!;
  await page.mouse.click(viewport.width - 20, viewport.height / 2); // 右侧三分之一：下一页
  await expect(page.getByText(/^2 \/ \d+$/)).toBeVisible();

  await page.mouse.click(viewport.width / 2, viewport.height / 2); // 中间：呼出菜单
  await footer.getByRole('button', { name: '目录' }).click();
  const toc = page.getByRole('dialog', { name: '目录' });
  await expect(toc.getByText('读到这里')).toBeVisible();
  await toc.getByRole('button', { name: '第 2 章', exact: true }).click();
  await expect(page.getByRole('heading', { name: '第 2 章' }).first()).toBeVisible();

  await page.mouse.click(viewport.width / 2, viewport.height / 2);
  await page.locator('header').getByRole('button', { name: '返回' }).click();
  await expect(page).toHaveURL(/\/novels$/);
  await expect(row(page, '她的第七封信')).toBeVisible();
  await expect(page.getByRole('dialog', { name: '小说详情' })).toHaveCount(0); // 回到列表，不自动弹详情
  await row(page, '她的第七封信').getByRole('button').first().click();
  await expect(
    page
      .getByRole('dialog', { name: '小说详情' })
      .getByRole('button', { name: '继续阅读 · 第 2 章' })
  ).toBeVisible();
  await preview.screenshot('小说-返回列表', { fullPage: false });
});

test('@novels 付费书（非会员）：免费试读 → 试读末尾弹解锁 → 以后再说留入口 → 星尘二次确认解锁后接着读', async ({
  page,
  preview,
}) => {
  test.setTimeout(120_000);
  await preview.scenario('novels-paywall');
  await openNovels(page);
  await search(page, '她的第七封信');
  await row(page, '她的第七封信').getByRole('button').first().click();
  const detail = page.getByRole('dialog', { name: '小说详情' });
  await expect(detail.getByText('会员专享 · 可试读 1500 字')).toBeVisible();
  await expect(detail.getByText(/星尘永久解锁/)).toHaveCount(0); // 细则收在小问号里
  await detail.getByRole('button', { name: '试读说明' }).click();
  await expect(detail.getByText(/180 星尘永久解锁这一本/)).toBeVisible();
  await detail.getByRole('button', { name: '免费试读' }).click();
  await expect(page.getByRole('heading', { name: '第 1 章' }).first()).toBeVisible({
    timeout: 60_000,
  });

  const paywall = page.locator('[data-novel-paywall]');
  await expect(paywall).toHaveCount(0); // 打开时不弹，读到末尾才弹
  await page.locator('[data-novel-trial-end]').scrollIntoViewIfNeeded();
  await expect(paywall.getByRole('button', { name: '开通 VIP，人气精选全部畅读' })).toBeVisible();
  // 等弹出动画结束再截图
  await page.waitForFunction(() =>
    document.getAnimations().every((animation) => animation.playState !== 'running')
  );
  await expectMobileLayout(page);
  await preview.screenshot('小说-付费墙弹窗', { fullPage: false });

  await paywall.getByRole('button', { name: '以后再说' }).click();
  await expect(paywall).toHaveCount(0);
  await page.locator('[data-novel-trial-end]').getByRole('button', { name: '继续阅读' }).click();
  const buy = paywall.getByRole('button', { name: '180 星尘，只解锁这一本' });
  await buy.click();
  await expect(paywall.getByRole('button', { name: '再点一次，扣 180 星尘' })).toBeVisible();
  await paywall.getByRole('button', { name: '再点一次，扣 180 星尘' }).click();
  await expect(page.getByText('已解锁，接着读吧')).toBeVisible();
  await expect(paywall).toHaveCount(0);
  await expect(page.locator('[data-novel-trial-end]')).toHaveCount(0);
  await expect(page.getByText('— 下一章自动接上 —')).toBeVisible();
});

test('@novels 付费书翻页模式：翻到试读最后一页不弹，读完再往后翻才弹', async ({
  page,
  preview,
}) => {
  test.setTimeout(120_000);
  await preview.scenario('novels-paywall');
  await openNovels(page);
  await search(page, '她的第七封信');
  await row(page, '她的第七封信').getByRole('button').first().click();
  await page
    .getByRole('dialog', { name: '小说详情' })
    .getByRole('button', { name: '免费试读' })
    .click();
  await expect(page.getByRole('heading', { name: '第 1 章' }).first()).toBeVisible({
    timeout: 60_000,
  });
  await page.locator('footer').getByRole('button', { name: '设置' }).click();
  const settings = page.getByRole('dialog', { name: '阅读设置' });
  await settings.getByRole('button', { name: '左右翻页' }).click();
  await page.keyboard.press('Escape');
  await expect(settings).toHaveCount(0); // 面板收起动画结束前点击会落在遮罩上

  const indicator = page.getByText(/^1 \/ \d+$/);
  await expect(indicator).toBeVisible();
  const total = Number((await indicator.innerText()).split('/')[1]);
  const viewport = page.viewportSize()!;
  const turn = () => page.mouse.click(viewport.width - 20, viewport.height / 2);
  for (let i = 2; i <= total; i += 1) {
    await turn();
    await expect(page.getByText(`${i} / ${total}`)).toBeVisible();
  }
  const paywall = page.locator('[data-novel-paywall]');
  await expect(page.locator('[data-novel-trial-end]')).toBeVisible();
  await expect(paywall).toHaveCount(0); // 最后一页还没读，不挡字
  await turn();
  await expect(paywall.getByRole('button', { name: '开通 VIP，人气精选全部畅读' })).toBeVisible();
});

test('@novels 上下滚动：右侧细线滑块按住拖到本章任意处，底栏无章节进度条和日夜键，背景跟 App 昼夜', async ({
  page,
  preview,
}) => {
  test.setTimeout(120_000);
  await preview.scenario('novels');
  await openNovels(page);
  await search(page, '她的第七封信');
  await row(page, '她的第七封信').getByRole('button').first().click();
  await page
    .getByRole('dialog', { name: '小说详情' })
    .getByRole('button', { name: '开始阅读' })
    .click();
  await expect(page.getByRole('heading', { name: '第 1 章' }).first()).toBeVisible({
    timeout: 60_000,
  });

  const footer = page.locator('footer');
  await expect(footer.getByRole('slider')).toHaveCount(0);
  await expect(footer.getByRole('button', { name: /^(夜间|日间)$/ })).toHaveCount(0);
  await expect(footer.getByRole('button', { name: '上一章' })).toBeDisabled();
  await expect(footer.getByRole('button', { name: '下一章' })).toBeEnabled();

  // 菜单展开时滑块常驻
  const thumb = page.locator('[data-reader-thumb]');
  await expect(thumb).toHaveCSS('opacity', '1');
  const viewport = page.viewportSize()!;
  await page.mouse.click(viewport.width / 2, viewport.height / 2); // 点中间收起菜单
  await expect(thumb).toHaveCSS('opacity', '0', { timeout: 5_000 }); // 不滚动就不出现
  await page.mouse.wheel(0, 300);
  await expect(thumb).toHaveCSS('opacity', '1'); // 一滑就出现

  const box = (await thumb.boundingBox())!;
  expect(box.width).toBeGreaterThanOrEqual(44); // 触控区够大
  const reader = page.locator('[data-chapter="1"]').locator('..');
  const before = await reader.evaluate((el) => el.scrollTop);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 + 240, { steps: 8 });
  const percent = page.locator('[data-reader-thumb-percent]');
  await expect(percent).toHaveCSS('opacity', '1');
  await expect(percent).toHaveText(/^([1-9]\d?|100)%$/);
  await preview.screenshot('小说-阅读-滑块拖动', { fullPage: false });
  await page.mouse.up();
  expect(await reader.evaluate((el) => el.scrollTop)).toBeGreaterThan(before + 200);
  await expect(percent).toHaveCSS('opacity', '0');
  await expect(page.locator('header')).toHaveCSS('opacity', '0'); // 拖滑块不呼出菜单
  await expect(thumb).toHaveCSS('opacity', '0', { timeout: 5_000 }); // 停下 1.5 秒收起

  // App 切到白天：阅读页换成白天背景，设置里背景只列白天两种
  await page.addInitScript(() => window.localStorage.setItem('st_miniapp_theme', 'day'));
  await page.reload();
  await expect(page.getByRole('heading', { name: '第 1 章' }).first()).toBeVisible({
    timeout: 60_000,
  });
  await expect(footer.locator('..')).toHaveCSS('background-color', 'rgb(239, 230, 211)');
  await footer.getByRole('button', { name: '设置' }).click();
  const settings = page.getByRole('dialog', { name: '阅读设置' });
  await expect(settings.getByRole('button', { name: '羊皮纸' })).toHaveAttribute(
    'aria-pressed',
    'true'
  );
  await expect(settings.getByRole('button', { name: '浅色' })).toBeVisible();
  await expect(settings.getByRole('button', { name: '夜间' })).toHaveCount(0);
  await settings.getByRole('button', { name: '浅色' }).click();
  await expect(footer.locator('..')).toHaveCSS('background-color', 'rgb(247, 245, 242)');
  await page.keyboard.press('Escape');
  await expect(settings).toHaveCount(0);
  await preview.screenshot('小说-阅读-白天浅色', { fullPage: false });
});

test('@novels 收藏 › 小说：取消后这一行变暗留着，离开再回来才消失', async ({ page, preview }) => {
  await preview.scenario('novels');
  await page.goto('/creation?tab=favorites&fav=novels');
  const list = page.getByLabel('收藏的小说');
  const kinds = page.getByRole('navigation', { name: '收藏分类' });
  await expect(list.getByRole('button', { name: '取消喜欢' })).toHaveCount(2, { timeout: 60_000 });
  await list.getByRole('button', { name: '取消喜欢' }).first().click();
  await expect(list.getByRole('button', { name: '喜欢', exact: true })).toHaveCount(1); // 还在，只是变暗
  await kinds.getByRole('link', { name: '角色', exact: true }).click();
  await kinds.getByRole('link', { name: '小说', exact: true }).click();
  await expect(page.getByLabel('收藏的小说').getByRole('group')).toHaveCount(1);
});

test('@novels 列表失败给重试入口', async ({ page, preview }) => {
  await preview.scenario('novels-error');
  await page.goto('/novels');
  // Next 自带一个 role=alert 的路由播报节点，按文字筛
  await expect(page.getByRole('alert').filter({ hasText: '暂时没能加载小说' })).toBeVisible({
    timeout: 60_000,
  });
  // 页面不离开，只把模拟服务切回正常，再点重试
  const reset = await page.request.post(`${previewApiUrl}/__preview/reset`, {
    data: { scenario: 'novels' },
  });
  expect(reset.ok()).toBeTruthy();
  await page.getByRole('button', { name: '重新加载' }).click();
  await expect(libraryList(page)).toBeVisible({ timeout: 30_000 });
});

test('@novels @image @layout 小说栏「小说 | 影像」：切到影像底栏仍亮小说，下次点底栏回到上次那边', async ({
  page,
  preview,
}) => {
  await preview.scenario('novels');
  await openNovels(page);
  const novelsTab = mainNav(page).getByRole('link', { name: '小说', exact: true });
  await sectionTab(page, '影像').click();
  await expect(page).toHaveURL(/\/create$/);
  await expect(sectionTab(page, '影像')).toHaveAttribute('aria-current', 'page');
  await expect(page.locator('[data-image-work-id]').first()).toBeVisible();
  await expect(novelsTab).toHaveAttribute('aria-current', 'page');
  await expect(mainNav(page).getByRole('link', { name: '创作', exact: true })).not.toHaveAttribute(
    'aria-current',
    'page'
  );
  await expectMobileLayout(page);
  await preview.screenshot('小说栏-影像', { fullPage: false });

  // 去别的栏再回来：回到上次停的影像；关掉重开也记得
  await mainNav(page).getByRole('link', { name: '对话', exact: true }).click();
  await expect(page).toHaveURL(/\/chats$/);
  await novelsTab.click();
  await expect(page).toHaveURL(/\/create$/);
  await page.reload();
  await mainNav(page).getByRole('link', { name: '对话', exact: true }).click();
  await expect(page).toHaveURL(/\/chats$/);
  await novelsTab.click();
  await expect(page).toHaveURL(/\/create$/);

  // 切回小说：之后底栏回小说
  await sectionTab(page, '小说').click();
  await expect(page).toHaveURL(/\/novels$/);
  await expect(libraryList(page)).toBeVisible({ timeout: 60_000 });
  await mainNav(page).getByRole('link', { name: '对话', exact: true }).click();
  await expect(page).toHaveURL(/\/chats$/);
  await novelsTab.click();
  await expect(page).toHaveURL(/\/novels$/);
});
