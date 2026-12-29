import { previewApiUrl } from './fixtures';
import { test, expect, chatPath, sendChat, expectMobileLayout } from './fixtures.js';
import type { ReportFirstTokenRequest } from '@miniapp/shared';
import type { ForkConversationData, ListConversationsData } from '@miniapp/shared';
import type { Page } from '@playwright/test';
import { IDS } from './fixtures.js';
import { CHAT_SESSION_IDS, LONG_SESSION_TITLE, SURPLUS_PREVIEW_MODEL } from '../fixtures/data.js';

function likeResponse(page: Page) {
  return page.waitForResponse(
    (response) => response.url().endsWith('/like') && response.request().method() === 'PUT'
  );
}

test('@chat @chat-worker-fallback @layout Worker不可用时保留原文与输入，仍可发送下一轮', async ({
  page,
  preview,
}) => {
  await preview.scenario('chat-edit');
  await page.addInitScript(() => {
    Object.defineProperty(window, 'Worker', {
      configurable: true,
      value: class {
        constructor() {
          throw new Error('local fixture worker unavailable');
        }
      },
    });
  });
  await page.goto(chatPath);
  const fallback = page.locator(
    '[data-reply-state="original"][data-fallback-reason="WORKER_UNAVAILABLE"]'
  );
  await expect(fallback.first()).toBeVisible();
  await expect(fallback.first()).toContainText('故事');
  const input = page.getByRole('textbox', { name: '输入消息' });
  await input.fill('故障之后仍要保留的本地草稿');
  await expect(input).toHaveValue('故障之后仍要保留的本地草稿');
  await page.getByRole('button', { name: '发送', exact: true }).click();
  await expect(page.getByRole('button', { name: '取消本次回复', exact: true })).toHaveCount(0);
  await expect(input).toHaveValue('');
  await expect
    .poll(
      async () =>
        (await preview.state()).requests.filter(
          (item) => item.method === 'POST' && item.path.endsWith('/messages')
        ).length
    )
    .toBe(1);
  await expectMobileLayout(page);
});

test('@chat @surplus @layout Surplus Intelligence 目录、发送、重答与取消沿用真实页面', async ({
  page,
  preview,
  request,
}) => {
  await preview.scenario('chat-surplus');
  const catalog = (await (await request.get(`${previewApiUrl}/api/v1/models/config`)).json()).data;
  expect(catalog).toMatchObject({
    selected_provider: SURPLUS_PREVIEW_MODEL.provider,
    selected_provider_model_id: SURPLUS_PREVIEW_MODEL.provider_model_id,
  });
  await page.goto(chatPath);
  await page.getByRole('button', { name: /展开引擎选择/ }).click();
  await expect(page.getByText('Surplus Intelligence', { exact: true }).first()).toBeVisible();
  await page.keyboard.press('Escape');
  const answer = page.getByText('「那就出发吧。」旅人轻轻合上地图，把下一步的选择留给你。', {
    exact: true,
  });
  await sendChat(page, '我们用 Surplus Intelligence 继续故事。');
  await expect(answer).toBeVisible();
  await expect(page.getByRole('button', { name: '取消本次回复', exact: true })).toHaveCount(0);
  const regenerated = page.waitForResponse(
    (response) => response.url().endsWith('/regenerate') && response.request().method() === 'POST'
  );
  await page.getByRole('button', { name: '换一个回复', exact: true }).click();
  const generation = await regenerated;
  expect(generation.ok()).toBeTruthy();
  await expect
    .poll(async () => {
      const current = (
        await (await request.get(`${previewApiUrl}/api/v1/conversations/${IDS.session}`)).json()
      ).data;
      const last = current.messages.at(-1);
      return { revision: last?.revision, status: last?.status };
    })
    .toEqual({ revision: 2, status: 'complete' });
  await expect(page.getByRole('button', { name: '取消本次回复', exact: true })).toHaveCount(0);
  await expect(answer).toHaveCount(1);
  const detail = (
    await (await request.get(`${previewApiUrl}/api/v1/conversations/${IDS.session}`)).json()
  ).data;
  expect(detail.messages.at(-1)).toMatchObject({
    model_id: SURPLUS_PREVIEW_MODEL.id,
    revision: 2,
    status: 'complete',
  });
  const started = page.waitForResponse(
    (response) => response.url().endsWith('/messages') && response.request().method() === 'POST'
  );
  await sendChat(page, '这一轮先停下来。');
  expect((await started).ok()).toBeTruthy();
  const cancelled = page.waitForResponse(
    (response) => response.url().endsWith('/cancel') && response.request().method() === 'POST'
  );
  await page.getByRole('button', { name: '取消本次回复', exact: true }).click();
  expect((await cancelled).ok()).toBeTruthy();
  await expect(page.getByRole('button', { name: '发送', exact: true })).toBeVisible();
  const stopped = (
    await (await request.get(`${previewApiUrl}/api/v1/conversations/${IDS.session}`)).json()
  ).data;
  expect(stopped.messages.at(-1)).toMatchObject({
    model_id: SURPLUS_PREVIEW_MODEL.id,
    status: 'interrupted',
    finish_reason: 'user_cancelled',
  });
  await page.reload();
  await expect(page.getByRole('button', { name: '发送', exact: true })).toBeVisible();
  expect((await preview.state()).wallet.credits).toBe(3600);
  await expectMobileLayout(page);
  await preview.screenshot('Surplus Intelligence 重答与停止');
});

test('@chat @surplus @layout Surplus 慢主调用由 OpenRouter 兜底交付且不改变模型选择', async ({
  page,
  preview,
  request,
}) => {
  await preview.scenario('chat-surplus-fallback');
  await page.goto(chatPath);
  await page.getByRole('button', { name: '关闭深度思考', exact: true }).click();
  await sendChat(page, '等一会儿，也请把故事接下去。');
  await expect(
    page.getByText('「那就出发吧。」旅人轻轻合上地图，把下一步的选择留给你。', { exact: true })
  ).toBeVisible();
  // The final text chunk can precede the terminal SSE event and persisted status.
  await expect(page.getByRole('button', { name: '取消本次回复', exact: true })).toHaveCount(0);
  const detail = (
    await (await request.get(`${previewApiUrl}/api/v1/conversations/${IDS.session}`)).json()
  ).data;
  expect(detail.messages.at(-1)).toMatchObject({
    model_id: 'preview-light',
    status: 'complete',
    finish_reason: 'stop',
  });
  const catalog = (await (await request.get(`${previewApiUrl}/api/v1/models/config`)).json()).data;
  expect(catalog).toMatchObject({
    selected_model_id: SURPLUS_PREVIEW_MODEL.id,
    selected_provider: 'surplus',
  });
  expect(
    (await preview.state()).requests.filter(
      (item) => item.method === 'POST' && item.path.endsWith('/messages')
    )
  ).toHaveLength(1);
  await page.reload();
  await expect(
    page.getByText('「那就出发吧。」旅人轻轻合上地图，把下一步的选择留给你。', { exact: true })
  ).toHaveCount(1);
  await expectMobileLayout(page);
  await preview.screenshot('Surplus Intelligence 选择与兜底回复');
});

test('@chat @chat-like @layout 回复操作紧凑排布，点赞立即反馈并持久保存', async ({
  page,
  preview,
}) => {
  await page.goto('/characters');
  await page.getByRole('tab', { name: '推荐', exact: true }).click();
  const card = page.locator(`[data-lobby-character-id="${IDS.character}"]`);
  const characterLike = card.getByRole('button', { name: '点赞 林间旅人', exact: true });
  await expect(characterLike).toContainText('128');
  await card.getByRole('button', { name: '查看 林间旅人 的详情', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: '继续对话', exact: true }).click();
  await page.waitForURL(/\/chat\//);
  const like = page.getByTitle('赞第 1 轮回复', { exact: true });
  await like.scrollIntoViewIfNeeded();
  const box = await like.boundingBox();
  expect(box?.width).toBeGreaterThanOrEqual(36);
  expect(box?.height).toBeGreaterThanOrEqual(44);
  await page.getByRole('textbox', { name: '输入消息' }).fill('点赞不影响我正在写的话');
  const saved = likeResponse(page);
  await like.click({ position: { x: 4, y: 24 } });
  await expect(like).toHaveAttribute('aria-pressed', 'true');
  expect((await saved).ok()).toBeTruthy();
  await expect(page.getByRole('textbox', { name: '输入消息' })).toHaveValue(
    '点赞不影响我正在写的话'
  );
  await preview.screenshot('回复点赞选中');
  await page.getByRole('button', { name: '返回发现', exact: true }).click();
  await expect(characterLike).toContainText('129');
  await expect(characterLike).toHaveAttribute('aria-pressed', 'false');
  await card.getByRole('button', { name: '查看 林间旅人 的详情', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: '继续对话', exact: true }).click();
  await page.waitForURL(/\/chat\//);
  await page.reload();
  await expect(like).toHaveAttribute('aria-pressed', 'true');
  const removed = likeResponse(page);
  await like.click();
  expect((await removed).ok()).toBeTruthy();
  await expect(like).toHaveAttribute('aria-pressed', 'false');
  await page.reload();
  await expect(like).toHaveAttribute('aria-pressed', 'false');
  expect((await preview.state()).wallet.credits).toBe(3600);
  await page.getByRole('button', { name: '返回发现', exact: true }).click();
  await expect(characterLike).toContainText('128');
  await expectMobileLayout(page);
});

test('@chat @chat-like @layout 点赞失败恢复未赞状态，再试不打断输入', async ({ page, preview }) => {
  await preview.scenario('chat-like-error');
  await page.goto(chatPath);
  await page.getByRole('textbox', { name: '输入消息' }).fill('我还在想下一句');
  const like = page.getByTitle('赞第 1 轮回复', { exact: true });
  const failed = likeResponse(page);
  await like.click();
  expect((await failed).status()).toBe(503);
  await expect(like).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByText('点赞没能保存，请再试一次。', { exact: true })).toBeVisible();
  await expect(page.getByRole('textbox', { name: '输入消息' })).toHaveValue('我还在想下一句');
  const retry = likeResponse(page);
  await like.click();
  expect((await retry).ok()).toBeTruthy();
  await expect(like).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByText('点赞没能保存，请再试一次。', { exact: true })).toHaveCount(0);
  await expectMobileLayout(page);
});

test('@chat @chat-like 历史回复可点赞，分支与重新生成各自独立', async ({
  page,
  preview,
  request,
}) => {
  // Includes deep history, branching, regeneration and a full reload; individual
  // assertion deadlines stay unchanged while this complete flow gets its own budget.
  test.setTimeout(90_000);
  await preview.scenario('chat-branch');
  await page.goto(chatPath);
  await loadBranchTurn(page, 20);
  const sourceLike = page.getByTitle('赞第 20 轮回复', { exact: true });
  const saved = likeResponse(page);
  await sourceLike.click();
  expect((await saved).ok()).toBeTruthy();
  await expect(sourceLike).toHaveAttribute('aria-pressed', 'true');
  const branch = await openBranch(page, 20);
  const inheritedLike = page.getByTitle('赞第 20 轮回复', { exact: true });
  await expect(inheritedLike).toHaveAttribute('aria-pressed', 'false');
  const branchSaved = likeResponse(page);
  await inheritedLike.click();
  expect((await branchSaved).ok()).toBeTruthy();
  await page.getByRole('button', { name: '换一个回复', exact: true }).click();
  await expect(
    page.getByText('「那就出发吧。」旅人轻轻合上地图，把下一步的选择留给你。', { exact: true })
  ).toBeVisible();
  await expect(inheritedLike).toHaveAttribute('aria-pressed', 'false');
  await page.reload();
  await expect(inheritedLike).toHaveAttribute('aria-pressed', 'false');
  const original = await request.get(
    `${previewApiUrl}/api/v1/conversations/${IDS.session}?before_turn_index=21`
  );
  const detail = (await original.json()).data as import('@miniapp/shared').GetConversationData;
  expect(detail.messages.find((m) => m.id === branch.messages.at(-1)?.id)?.liked).toBe(true);
});

async function scrollChatTo(page: Page, top: number) {
  const scroller = page.locator('div.chat-scroll-area');
  await scroller.evaluate(async (node, targetTop) => {
    node.scrollTop = targetTop;
    node.dispatchEvent(new Event('scroll'));
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
    );
  }, top);
}

async function scrollChatToBottom(page: Page) {
  const scroller = page.locator('div.chat-scroll-area');
  await scroller.evaluate(async (node) => {
    node.scrollTop = Math.max(0, node.scrollHeight - node.clientHeight);
    node.dispatchEvent(new Event('scroll'));
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
    );
  });
}

/** 在虚拟滚动列表中定位指定轮次的操作按钮：若尚未加载则翻到顶部点「查看更早的消息」，已加载则步进滚入视口。 */
async function loadBranchTurn(page: Page, turn: number) {
  const button = page.getByRole('button', { name: `第${turn}轮角色回复操作`, exact: true });
  const loadMore = page.getByRole('button', { name: '查看更早的消息', exact: true });
  const scroller = page.locator('div.chat-scroll-area');

  for (let count = 0; count < 10; count += 1) {
    if (await button.count()) return button;
    await scrollChatTo(page, 0);
    if (await button.count()) return button;

    const earliestMounted = await scroller.evaluate((node) => {
      const turns = Array.from(node.querySelectorAll<HTMLElement>('[data-chat-turn]'))
        .map((el) => Number(el.dataset.chatTurn))
        .filter((value) => Number.isFinite(value) && value > 0);
      return turns.length > 0 ? Math.min(...turns) : Number.POSITIVE_INFINITY;
    });

    const hasMoreButton = (await loadMore.count()) > 0;
    if (earliestMounted <= turn || !hasMoreButton) {
      const metrics = await scroller.evaluate((node) => ({
        max: Math.max(0, node.scrollHeight - node.clientHeight),
        step: Math.max(180, Math.floor(node.clientHeight * 0.55)),
      }));
      for (let pos = 0; pos <= metrics.max + metrics.step; pos += metrics.step) {
        await scrollChatTo(page, Math.min(pos, metrics.max));
        if (await button.count()) return button;
        if (pos >= metrics.max) break;
      }
      if (!hasMoreButton) break;
    }

    const loaded = page.waitForResponse(
      (response) =>
        response.url().includes('before_turn_index=') && response.request().method() === 'GET'
    );
    await loadMore.click();
    await loaded;
    await expect(page.getByRole('button', { name: '加载中', exact: true })).toHaveCount(0);
  }
  throw new Error(`第 ${turn} 轮没有加载出来`);
}

/** 从顶部步进扫到底部，收集虚拟滚动过程中经过的全部轮次编号（去重保序），同时核对单帧挂载行数有界。 */
async function sweepLoadedTurns(page: Page) {
  const scroller = page.locator('div.chat-scroll-area');
  await scrollChatTo(page, 0);
  const seen = new Set<number>();
  let maxMountedRows = 0;
  let pos = 0;

  for (let guard = 0; guard < 180; guard += 1) {
    const sample = await scroller.evaluate((node) => {
      const mountedRows = node.querySelectorAll('[data-index]').length;
      const buttons = Array.from(
        node.querySelectorAll<HTMLElement>('button[aria-label$="轮角色回复操作"]')
      );
      const turns = buttons
        .map((el) => Number(el.getAttribute('aria-label')?.match(/^第(\d+)轮/)?.[1]))
        .filter((value) => Number.isFinite(value));
      return {
        mountedRows,
        turns,
        maxScroll: Math.max(0, node.scrollHeight - node.clientHeight),
        step: Math.max(200, Math.floor(node.clientHeight * 0.6)),
      };
    });
    maxMountedRows = Math.max(maxMountedRows, sample.mountedRows);
    for (const turn of sample.turns) seen.add(turn);
    if (pos >= sample.maxScroll) break;
    pos = Math.min(sample.maxScroll, pos + sample.step);
    await scrollChatTo(page, pos);
  }

  return {
    turns: [...seen].sort((a, b) => a - b),
    maxMountedRows,
  };
}

test('@chat @chat-history 旧WebView连续翻完200轮，完整记录与草稿保留', async ({
  page,
  preview,
}) => {
  await preview.scenario('chat-branch');
  await page.addInitScript(() => {
    Object.defineProperty(Array.prototype, 'findLast', { value: undefined, configurable: true });
  });
  await page.goto(chatPath);
  await expect(
    page.getByRole('button', { name: '第200轮角色回复操作', exact: true })
  ).toBeInViewport();
  await page.getByRole('textbox', { name: '输入消息' }).fill('翻页时保留的草稿');
  await loadBranchTurn(page, 1);
  await expect(page.getByRole('button', { name: '查看更早的消息', exact: true })).toHaveCount(0);
  await expect(page.locator('style[data-reply-shared-base]')).toHaveCount(1);
  const { turns, maxMountedRows } = await sweepLoadedTurns(page);
  expect(turns).toEqual(Array.from({ length: 200 }, (_, index) => index + 1));
  expect(maxMountedRows, '200轮长会话下虚拟列表单帧挂载行数应保持有界').toBeLessThanOrEqual(24);
  await expect(page.getByRole('textbox', { name: '输入消息' })).toHaveValue('翻页时保留的草稿');
  await expectMobileLayout(page);
});

test('@chat @chat-virtual @layout 长会话虚拟滚动：DOM有界、共享样式、上翻锚定、进度条跳轮、切字号重测与编辑钉住', async ({
  page,
  preview,
}) => {
  await preview.scenario('chat-branch');
  await page.goto(chatPath);
  const scroller = page.locator('div.chat-scroll-area');
  const latestButton = page.getByRole('button', { name: '第200轮角色回复操作', exact: true });
  await expect(latestButton).toBeInViewport();
  await expect(page.getByRole('button', { name: '回到最新', exact: true })).toHaveCount(0);

  // 1. 首屏贴底且 DOM 行数与共享样式有界（不逐气泡重复注入基础 <style>）。
  const initialStats = await page.evaluate(() => ({
    scrollTop: document.querySelector('div.chat-scroll-area')?.scrollTop ?? 0,
    mountedRows: document.querySelectorAll('div.chat-scroll-area [data-index]').length,
    sharedStyles: document.querySelectorAll('style[data-reply-shared-base]').length,
    bubbleStyles: document.querySelectorAll('div.chat-scroll-area style').length,
  }));
  expect(initialStats.scrollTop).toBeGreaterThan(0);
  expect(initialStats.mountedRows).toBeGreaterThan(0);
  expect(initialStats.mountedRows).toBeLessThan(20);
  expect(initialStats.sharedStyles).toBe(1);
  expect(initialStats.bubbleStyles).toBe(0);

  // 2. 上翻加载两页历史（共 75 轮 = 150 条消息）：保持阅读锚点不跳回顶部，挂载行数仍严格有界。
  const loadMore = page.getByRole('button', { name: '查看更早的消息', exact: true });
  for (let step = 0; step < 2; step += 1) {
    await scrollChatTo(page, 0);
    const loaded = page.waitForResponse(
      (response) =>
        response.url().includes('before_turn_index=') && response.request().method() === 'GET'
    );
    await loadMore.click();
    await loaded;
    await expect(page.getByRole('button', { name: '加载中', exact: true })).toHaveCount(0);
    const afterLoad = await scroller.evaluate((node) => ({
      scrollTop: node.scrollTop,
      mountedRows: node.querySelectorAll('[data-index]').length,
    }));
    expect(afterLoad.scrollTop, '上翻加载历史后应保留原阅读锚点而非归零').toBeGreaterThan(200);
    expect(afterLoad.mountedRows, '加载 150 条历史后挂载行数仍应有界').toBeLessThan(25);
  }

  // 3. 左侧进度条（ChatScrollRail）在虚拟滚动下无全表 DOM 查询正常拖选并跳轮。
  const beforeRailScroll = await scroller.evaluate((node) => node.scrollTop);
  await scrollChatTo(page, Math.max(300, beforeRailScroll - 320));
  const railHit = page.locator('.chat-rail-hit');
  await expect(page.locator('.chat-rail')).toHaveClass(/\bon\b/);
  const hitBox = (await railHit.boundingBox())!;
  const pressX = hitBox.x + Math.min(12, hitBox.width / 2);
  const startY = hitBox.y + hitBox.height * 0.65;
  const targetY = hitBox.y + hitBox.height * 0.35;
  await page.mouse.move(pressX, startY);
  await page.mouse.down();
  await page.mouse.move(pressX, targetY, { steps: 4 });
  const peek = page.locator('.chat-rail-peek');
  await expect(peek).toHaveClass(/\bon\b/);
  const targetTurnText = (await peek.textContent()) ?? '';
  const targetTurn = Number(targetTurnText.match(/第\s*(\d+)\s*轮/)?.[1]);
  expect(targetTurn).toBeGreaterThan(0);
  await page.mouse.up();
  await expect
    .poll(() =>
      scroller.evaluate((node, expectedTurn) => {
        const anchor = node.querySelector<HTMLElement>(`[data-chat-turn="${expectedTurn}"]`);
        return Boolean(anchor);
      }, targetTurn)
    )
    .toBe(true);

  // 4. 切换正文字号后虚拟列表重测高度，可见行间无重叠且无横向溢出。
  await page.getByRole('button', { name: '工具箱', exact: true }).click();
  await page.getByRole('button', { name: '界面设置', exact: true }).click();
  await page.getByRole('button', { name: '大一档' }).click();
  await page.getByRole('button', { name: '大一档' }).click();
  await expect(page.locator('[data-chat-surface]')).toHaveCSS('--reply-scale', '1.25');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('heading', { name: '工具箱', exact: true })).toHaveCount(0);
  await expectMobileLayout(page);
  await expect
    .poll(() =>
      scroller.evaluate((node) => {
        const rows = Array.from(node.querySelectorAll<HTMLElement>('[data-index]'))
          .map((el) => ({
            index: Number(el.dataset.index),
            rect: el.getBoundingClientRect(),
          }))
          .sort((a, b) => a.index - b.index);
        for (let i = 1; i < rows.length; i += 1) {
          if (rows[i]!.index !== rows[i - 1]!.index + 1) continue;
          if (rows[i]!.rect.top < rows[i - 1]!.rect.bottom - 2) return false;
        }
        return rows.length > 0;
      })
    )
    .toBe(true);
  await preview.screenshot('长会话虚拟滚动-大字号无重叠', { fullPage: false });

  // 5. 回到最新并开启就地编辑：滚到顶部时编辑态行被钉住不卸载，草稿保留。
  await page.getByRole('button', { name: '回到最新', exact: true }).click();
  await expect(latestButton).toBeInViewport();
  await page.getByRole('button', { name: '编辑第200轮角色正文', exact: true }).click();
  const inlineEditor = page.getByRole('textbox', { name: '编辑角色回复' });
  await inlineEditor.fill('滚离视口也要保留的编辑草稿');
  await scrollChatTo(page, 0);
  await expect(inlineEditor).toBeAttached();
  await expect(inlineEditor).toHaveValue('滚离视口也要保留的编辑草稿');
  await scrollChatToBottom(page);
  await page.getByRole('button', { name: '取消', exact: true }).click();
  await expect(inlineEditor).toHaveCount(0);
  // 退出编辑后回到真正底部（大字号重测可能拉长末尾高度），确认下一轮流式自动贴底。
  await scrollChatToBottom(page);
  await expect(latestButton).toBeInViewport();

  // 6. 贴底发送新一轮，流式回复自动跟底且 DOM 行数依然有界。
  await sendChat(page, '继续沿着山谷往前走。');
  await expect(
    page.getByText('「那就出发吧。」旅人轻轻合上地图，把下一步的选择留给你。', { exact: true })
  ).toBeInViewport();
  const afterSendRows = await scroller.locator('[data-index]').count();
  expect(afterSendRows).toBeLessThan(25);
  await expectMobileLayout(page);
});

async function openBranch(page: Page, turn: number): Promise<ForkConversationData> {
  const button = await loadBranchTurn(page, turn);
  const response = page.waitForResponse(
    (item) => item.url().endsWith('/branch') && item.request().method() === 'POST'
  );
  await button.click();
  await page.getByRole('button', { name: /分支到新聊天/ }).click();
  const result = await response;
  expect(result.ok()).toBeTruthy();
  const body = (await result.json()) as { data: ForkConversationData };
  await expect(page).toHaveURL(new RegExp(`session=${body.data.session.id}`));
  return body.data;
}

test('@chat @chat-branch @layout 200轮回到第20轮分支，原对话和草稿保留在列表', async ({
  page,
  preview,
  request,
}) => {
  await preview.scenario('chat-branch');
  await page.goto(chatPath);
  await expect(
    page.getByRole('button', { name: '第200轮角色回复操作', exact: true })
  ).toBeAttached();
  await page.getByRole('textbox', { name: '输入消息' }).fill('留在原对话的想法');
  const button = await loadBranchTurn(page, 20);
  await button.scrollIntoViewIfNeeded();
  const box = await button.boundingBox();
  expect(box?.width).toBeGreaterThanOrEqual(44);
  expect(box?.height).toBeGreaterThanOrEqual(44);
  await preview.screenshot('历史回复的分支入口');
  const result = await openBranch(page, 20);
  expect(result.session.branch).toMatchObject({
    source_session_id: IDS.session,
    source_turn_index: 20,
    inherited_turns: 20,
  });
  expect(
    result.messages.filter((message) => message.role === 'assistant' && message.turn_index > 0)
  ).toHaveLength(20);
  expect(result.has_more).toBe(false);
  expect(result.messages.at(-1)?.content).toContain('第 20 轮');
  await expect(page.getByRole('textbox', { name: '输入消息' })).toHaveValue('');
  await expect(page.getByText(/这是第 200 轮的故事/)).toHaveCount(0);
  await expect(page.getByRole('button', { name: '返回原对话' })).toHaveCount(0);
  expect((await preview.state()).wallet.credits).toBe(3600);
  await expectMobileLayout(page);
  await preview.screenshot('已进入独立分支');
  await sendChat(page, '我们从这里走另一条路。');
  await expect(
    page.getByText('「那就出发吧。」旅人轻轻合上地图，把下一步的选择留给你。', { exact: true })
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: '第21轮角色回复操作', exact: true })
  ).toBeAttached();
  await page.reload();
  await expect(
    page.getByRole('button', { name: '第21轮角色回复操作', exact: true })
  ).toBeAttached();
  await page.getByRole('button', { name: '对话记录', exact: true }).click();
  const drawer = page.getByRole('dialog', { name: '对话记录' });
  await expect(
    drawer
      .getByTestId(`session-row-${result.session.id}`)
      .getByText('从第20轮分出', { exact: true })
  ).toBeVisible();
  await preview.screenshot('原对话与新分支并列');
  await drawer
    .getByTestId(`session-row-${IDS.session}`)
    .getByRole('button', { name: /^打开对话/ })
    .click();
  await expect(page).toHaveURL(new RegExp(`session=${IDS.session}`));
  // Reload deliberately starts a new in-memory draft lifetime; verify the source conversation itself survived.
  await expect(
    page.getByRole('button', { name: '第200轮角色回复操作', exact: true })
  ).toBeAttached();
  const listed = await request.get(`${previewApiUrl}/api/v1/conversations`);
  const sessions = ((await listed.json()) as { data: ListConversationsData }).data.sessions;
  expect(sessions).toHaveLength(2);
  expect(sessions.find((item) => item.id === IDS.session)?.message_count).toBe(400);
});

test('@chat @chat-branch 最新轮分支仅继承50轮，分支再分支与重答不改变原会话', async ({
  page,
  preview,
  request,
}) => {
  await preview.scenario('chat-branch');
  await page.goto(chatPath);
  await expect(
    page.getByRole('button', { name: '第200轮角色回复操作', exact: true })
  ).toBeAttached();
  const branch = await openBranch(page, 200);
  expect(branch.session.branch?.inherited_turns).toBe(50);
  expect(branch.session.message_count).toBe(100);
  expect(branch.has_more).toBe(true);
  // 加载更早的消息后视线会停回原来那条，最上面的轮次可能马上被虚拟列表收走，所以没看到就再滚上去
  await expect(async () => {
    await loadBranchTurn(page, 1);
    await expect(page.getByText(/这是第 151 轮的故事/)).toBeAttached({ timeout: 1000 });
  }).toPass({ timeout: 20_000 });
  await expect(page.getByText(/这是第 150 轮的故事/)).toHaveCount(0);
  const nested = await openBranch(page, 50);
  expect(nested.session.branch?.source_session_id).toBe(branch.session.id);
  expect(nested.session.branch?.inherited_turns).toBe(50);
  await page.getByRole('button', { name: '换一个回复', exact: true }).click();
  await expect(
    page.getByText('「那就出发吧。」旅人轻轻合上地图，把下一步的选择留给你。', { exact: true })
  ).toBeVisible();
  await page.reload();
  await expect(
    page.getByText('「那就出发吧。」旅人轻轻合上地图，把下一步的选择留给你。', { exact: true })
  ).toBeVisible();
  const original = await request.get(`${previewApiUrl}/api/v1/conversations/${IDS.session}`);
  const unchanged = ((await original.json()) as { data: ForkConversationData }).data;
  expect(unchanged.messages.at(-1)?.content).toContain('第 200 轮的故事');
  expect(unchanged.session.message_count).toBe(400);
});

test('@chat @chat-branch @layout 分支丢响应重试不重复建对话，失败保留草稿', async ({
  page,
  preview,
  request,
}) => {
  await preview.scenario('chat-branch-error');
  const keys: string[] = [];
  page.on('request', (request) => {
    if (request.method() === 'POST' && request.url().endsWith('/branch'))
      keys.push((request.postDataJSON() as { request_id: string }).request_id);
  });
  await page.goto(chatPath);
  await expect(
    page.getByRole('button', { name: '第20轮角色回复操作', exact: true })
  ).toBeAttached();
  await page.getByRole('textbox', { name: '输入消息' }).fill('这段还没发出去');
  const failed = page.waitForResponse(
    (response) => response.url().endsWith('/branch') && response.status() === 503
  );
  await page.getByRole('button', { name: '第20轮角色回复操作', exact: true }).click();
  await page.getByRole('button', { name: /分支到新聊天/ }).click();
  await failed;
  await expect(page.getByRole('textbox', { name: '输入消息' })).toHaveValue('这段还没发出去');
  await expect(page).toHaveURL(new RegExp(`session=${IDS.session}`));
  await expect(page.getByRole('button', { name: '第20轮角色回复操作', exact: true })).toBeEnabled();
  await preview.screenshot('分支失败保留对话和输入');
  await openBranch(page, 20);
  expect(keys).toHaveLength(2);
  expect(keys[0]).toBe(keys[1]);
  const listed = await request.get(`${previewApiUrl}/api/v1/conversations`);
  expect(((await listed.json()) as { data: ListConversationsData }).data.sessions).toHaveLength(2);
  await page.getByRole('button', { name: '对话记录', exact: true }).click();
  await page
    .getByRole('dialog', { name: '对话记录' })
    .getByTestId(`session-row-${IDS.session}`)
    .getByRole('button', { name: /^打开对话/ })
    .click();
  await expect(page.getByRole('textbox', { name: '输入消息' })).toHaveValue('这段还没发出去');
  await expectMobileLayout(page);
});

test('@chat 同批文字后报错仍保留回复，首字不会误判为无字失败', async ({ page, preview }) => {
  await preview.scenario('chat-partial-error');
  const reports: ReportFirstTokenRequest[] = [];
  page.on('request', (request) => {
    if (request.method() === 'POST' && request.url().endsWith('/first-token'))
      reports.push(request.postDataJSON() as ReportFirstTokenRequest);
  });
  await page.goto(chatPath);
  await page.getByRole('button', { name: '关闭深度思考', exact: true }).click();
  await sendChat(page);
  await expect(page.getByText('旅人已经说出口的话会留在这里。', { exact: true })).toBeVisible();
  await expect(page.getByRole('textbox', { name: '输入消息' })).toBeEnabled();
  await expect.poll(() => reports.length).toBe(1);
  expect(reports[0]).toMatchObject({
    measurement_method: 'client_committed_v4',
    outcome: 'observed',
  });
  await page.reload();
  await expect(page.getByText('旅人已经说出口的话会留在这里。', { exact: true })).toBeVisible();
  expect(reports).toHaveLength(1);
  await preview.screenshot('同批流错误保留已收到文字');
});

test('@chat 首字交付不等待滚回最新消息，单轮只回报一次', async ({ page, preview }) => {
  await preview.scenario('chat-slow');
  const reports: ReportFirstTokenRequest[] = [];
  page.on('request', (request) => {
    if (request.method() === 'POST' && request.url().endsWith('/first-token'))
      reports.push(request.postDataJSON() as ReportFirstTokenRequest);
  });
  await page.goto(chatPath);
  await page.getByRole('button', { name: '关闭深度思考', exact: true }).click();
  // The long user message leaves the arriving answer below the scroll viewport.
  await sendChat(page, Array(60).fill('旅人继续讲述沿途的故事。').join('\n'));
  const scroller = page.locator('div.chat-scroll-area');
  await expect
    .poll(() => scroller.evaluate((node) => node.scrollHeight - node.clientHeight))
    .toBeGreaterThan(500);
  await scroller.evaluate((node) => {
    node.scrollTop = 0;
    node.dispatchEvent(new Event('scroll'));
  });
  await expect.poll(() => reports.length).toBe(1);
  expect(reports[0]).toMatchObject({
    measurement_method: 'client_committed_v4',
    outcome: 'observed',
    backgrounded: false,
  });
  expect(reports[0]!.first_token_visible_ms).toBeLessThan(10_000);
  const answer = page.getByText('「那就出发吧。」旅人轻轻合上地图，把下一步的选择留给你。', {
    exact: true,
  });
  await expect(answer).toBeAttached();
  await expect(answer).not.toBeInViewport();
  await scroller.evaluate((node) => {
    node.scrollTop = node.scrollHeight;
    node.dispatchEvent(new Event('scroll'));
  });
  await expect(answer).toBeInViewport();
  expect(reports).toHaveLength(1);
  await preview.screenshot('滚动位置不改变首字交付');
});

test('@chat 首字迟到只提示网络慢，回复到达后提示消失且不误报重试', async ({ page, preview }) => {
  await preview.scenario('chat-late-first-token');
  await page.goto(chatPath);
  await page.getByRole('button', { name: '关闭深度思考', exact: true }).click();
  await sendChat(page, '这条回复会晚一点到');
  const slowNotice = page.getByText('网络有点慢，正在接收回复', { exact: true });
  await expect(slowNotice).toBeVisible();
  await expect(page.getByText('这次回应稍慢，再试一次吧', { exact: true })).toHaveCount(0);
  await preview.screenshot('首字迟到时的网络提示');
  await expect(
    page.getByText('「那就出发吧。」旅人轻轻合上地图，把下一步的选择留给你。', { exact: true })
  ).toBeAttached();
  await expect(slowNotice).toHaveCount(0);
  await expect(page.getByText('这次回应稍慢，再试一次吧', { exact: true })).toHaveCount(0);
});

test('@chat @layout 深度思考默认开启，正文出现后自动折叠', async ({ page, preview }) => {
  await preview.scenario('chat-slow');
  await page.goto(chatPath);
  await expect(page.getByRole('button', { name: '关闭深度思考', exact: true })).toBeVisible();
  await sendChat(page);
  await expect(page.getByLabel('思考内容', { exact: true })).toBeVisible();
  await expect(
    page.getByText('「那就出发吧。」旅人轻轻合上地图，把下一步的选择留给你。', { exact: true })
  ).toBeVisible();
  await expect(page.getByLabel('思考内容', { exact: true })).toHaveCount(0);
  // The final text precedes SSE done; wait for terminal auto-collapse before reopening it.
  await expect(page.getByRole('button', { name: '取消本次回复', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'thinking' }).click();
  await expect(page.getByLabel('思考内容', { exact: true })).toBeVisible();
  await expectMobileLayout(page);
  await preview.screenshot('思考折叠与正文');
  expect(
    (await preview.state()).requests.find((item) => item.path.endsWith('/messages'))
      ?.thinking_enabled
  ).toBe(true);
});

test('@chat 关闭思考后发送 false，正常展示正文', async ({ page, preview }) => {
  await page.goto(chatPath);
  await page.getByRole('button', { name: '关闭深度思考', exact: true }).click();
  await sendChat(page);
  await expect(
    page.getByText('「那就出发吧。」旅人轻轻合上地图，把下一步的选择留给你。', { exact: true })
  ).toBeVisible();
  await expect(page.getByRole('button', { name: 'thinking' })).toHaveCount(0);
  expect(
    (await preview.state()).requests.find((item) => item.path.endsWith('/messages'))
      ?.thinking_enabled
  ).toBe(false);
});

test('@chat 默认关思考的模型：默认发 false，用户点开后发 true 并记住', async ({
  page,
  preview,
}) => {
  await page.route('**/api/v1/models/config*', async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    body.data.catalog.tiers[0].models[0].thinking_default_off = true;
    await route.fulfill({ response, json: body });
  });
  const sent = async () =>
    (await preview.state()).requests
      .filter((item) => item.method === 'POST' && item.path.endsWith('/messages'))
      .map((item) => item.thinking_enabled);
  await page.goto(chatPath);
  const on = page.getByRole('button', { name: '开启深度思考', exact: true });
  const off = page.getByRole('button', { name: '关闭深度思考', exact: true });
  await expect(on).toBeVisible();
  await sendChat(page);
  await expect.poll(sent).toEqual([false]);
  await expect(page.getByRole('button', { name: '取消本次回复', exact: true })).toHaveCount(0);

  await on.click();
  await page.reload();
  await expect(off).toBeVisible();
  await sendChat(page, '再往前走一段');
  await expect.poll(sent).toEqual([false, true]);
});

test('@chat @chat-look @layout 界面设置：背景、采光、范围与字号即时生效并保留', async ({
  page,
  preview,
}) => {
  await page.goto(chatPath);
  const surface = page.locator('[data-chat-surface]');
  const background = page.getByTestId('chat-background');
  const openLook = async () => {
    await page.getByRole('button', { name: '工具箱', exact: true }).click();
    await page.getByRole('button', { name: '界面设置', exact: true }).click();
  };
  const heading = page.getByRole('heading', { name: '工具箱', exact: true });
  // 标题和右上角 AI玩法助手同在一行，拖滑杆时隐去的是再外一层的整个顶栏。
  const header = heading.locator('../..');
  await expect(background).toHaveCount(0);

  await openLook();
  await page.getByRole('button', { name: '用角色封面' }).click();
  await expect(background).toBeVisible();
  await expect(page.getByRole('button', { name: '仅此角色' })).toHaveAttribute(
    'aria-pressed',
    'true'
  );

  // 拖采光时面板其余部分让开，松手回来；夜间值写进本机。
  const light = page.getByLabel('采光');
  const box = (await light.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.2, box.y + box.height / 2, { steps: 4 });
  await expect(header).toHaveCSS('opacity', '0');
  await page.mouse.up();
  await expect(header).toHaveCSS('opacity', '1');
  const lightValue = await light.inputValue();
  expect(Number(lightValue)).toBeLessThan(40);

  // 坏图只提示一句，原背景不变。
  await page.locator('input[type=file][accept="image/*"]').setInputFiles({
    name: 'broken.jpg',
    mimeType: 'image/jpeg',
    buffer: Buffer.from('not an image'),
  });
  await expect(page.getByRole('alert')).toHaveText('这张图用不了，换一张试试');
  await expect(background).toBeVisible();

  await page.getByRole('button', { name: '大一档' }).click();
  await page.getByRole('button', { name: '大一档' }).click();
  await expect(surface).toHaveCSS('--reply-scale', '1.25');
  await expectMobileLayout(page);
  await preview.screenshot('chat-look', { fullPage: false });

  await page.keyboard.press('Escape');
  await expect(heading).toHaveCount(0);
  await page.reload();
  await expect(background).toBeVisible();
  await expect(surface).toHaveCSS('--reply-scale', '1.25');
  await openLook();
  await expect(page.getByLabel('采光')).toHaveValue(lightValue);
  await page.getByRole('button', { name: '不用背景' }).click();
  await expect(background).toHaveCount(0);
});

/** 「自定义」抽屉的开关：区域名仍叫「回复偏好」（新手引导靠它定位），标题字是「自定义」。 */
async function openReplyPreferences(page: Page) {
  await page
    .getByRole('region', { name: '回复偏好', exact: true })
    .locator('button[aria-expanded]')
    .first()
    .click();
}

test('@chat @layout 多行输入与回复偏好可操作，多个风格独立开关', async ({ page, preview }) => {
  await page.goto(chatPath);
  await page.getByRole('button', { name: '工具箱', exact: true }).click();
  await expect(page.getByRole('heading', { name: '工具箱', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('heading', { name: '工具箱', exact: true })).toHaveCount(0);
  await page
    .getByRole('textbox', { name: '输入消息' })
    .fill(Array(8).fill('这是一行较长的移动端输入内容。').join('\n'));
  await expect(page.getByRole('button', { name: '发送', exact: true })).toBeInViewport();
  await openReplyPreferences(page);
  await expect(page.getByText('回复长度', { exact: true })).toBeVisible();
  await expect(page.getByText('自定义', { exact: true })).toBeVisible();
  // 新设备前两次打开自动展开回复风格说明
  await expect(page.getByRole('button', { name: '回复风格说明' })).toHaveAttribute(
    'aria-expanded',
    'true'
  );
  // 剧情模式：四档单选，默认档选中，切换后说明随之变化并写入偏好。
  const driveModes = page.getByRole('radiogroup', { name: '剧情模式' });
  await expect(driveModes.getByRole('radio')).toHaveCount(4);
  await expect(driveModes.getByRole('radio', { name: '等 TA 撩' })).toBeChecked();
  await driveModes.getByRole('radio', { name: '替我演' }).click();
  await expect(driveModes.getByRole('radio', { name: '替我演' })).toBeChecked();
  await expect(
    page.getByText('你只管定方向，连你的戏份也一起写好。', { exact: false })
  ).toBeVisible();
  await page.reload();
  await openReplyPreferences(page);
  await expect(
    page.getByRole('radiogroup', { name: '剧情模式' }).getByRole('radio', { name: '替我演' })
  ).toBeChecked();
  // 人称：两项可都不选——再点已选中的一项即取消；名字全局保存，刷新后仍在。
  const persons = page.getByRole('region', { name: '人称', exact: true });
  const first = persons.getByRole('button', { name: '第一人称', exact: true });
  const third = persons.getByRole('button', { name: '第三人称', exact: true });
  await expect(first).toHaveAttribute('aria-pressed', 'true');
  await third.click();
  await expect(third).toHaveAttribute('aria-pressed', 'true');
  await expect(first).toHaveAttribute('aria-pressed', 'false');
  await third.click();
  await expect(third).toHaveAttribute('aria-pressed', 'false');
  await expect(first).toHaveAttribute('aria-pressed', 'false');
  await third.click();
  await expect(third).toHaveAttribute('aria-pressed', 'true');
  const storyName = persons.getByRole('textbox', { name: '名字' });
  await storyName.fill('  阿  轩 ');
  await storyName.press('Enter');
  await expect(storyName).toHaveValue('阿 轩');
  await expectMobileLayout(page);
  await preview.screenshot('回复偏好-人称与名字');
  await page.reload();
  await openReplyPreferences(page);
  const reloaded = page.getByRole('region', { name: '人称', exact: true });
  await expect(reloaded.getByRole('textbox', { name: '名字' })).toHaveValue('阿 轩');
  await expect(reloaded.getByRole('button', { name: '第三人称', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true'
  );
  await page.getByRole('button', { name: '详细', exact: true }).click();
  const dialogue = page.getByRole('switch', { name: '角色多说话', exact: true });
  const concise = page.getByRole('switch', { name: '节奏紧凑', exact: true });
  await dialogue.click();
  await concise.click();
  await expect(dialogue).toBeChecked();
  await expect(concise).toBeChecked();
  await dialogue.click();
  await expect(dialogue).not.toBeChecked();
  await expect(concise).toBeChecked();
  await expectMobileLayout(page);
  await preview.screenshot('多行输入与回复偏好');
});

test('@chat 余额不足显示补充入口，不产生回复', async ({ page, preview }) => {
  await preview.scenario('no-balance');
  await page.goto(chatPath);
  await sendChat(page);
  await expect(page.getByText(/星尘.*不足/).first()).toBeVisible();
  expect((await preview.state()).wallet.credits).toBe(0);
});

test('@chat @chat-edit @layout 最近十轮就地编辑、取消及删除单条，保留后续和输入草稿', async ({
  page,
  preview,
  request,
}) => {
  await preview.scenario('chat-edit');
  await page.goto(chatPath);
  await expect(
    page.getByRole('button', { name: '第12轮角色回复操作', exact: true })
  ).toBeInViewport();
  // 虚拟滚动下第 2/3 轮位于列表顶部，滚到顶部核对「最近十轮可编辑」边界再回到末尾操作第 11 轮。
  // 边界看我的消息：角色回复每轮都有操作按钮；窄屏顶部也只挂到第 3 轮我的消息，第 3 轮回复不在 DOM 里。
  await scrollChatTo(page, 0);
  await expect(page.getByRole('button', { name: '第2轮我的消息操作', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: '第3轮我的消息操作', exact: true })).toHaveCount(1);
  await scrollChatToBottom(page);
  await page.getByRole('textbox', { name: '输入消息' }).fill('我还没发送的内容');
  const editButton = page.getByRole('button', { name: '编辑第11轮角色正文', exact: true });
  await editButton.scrollIntoViewIfNeeded();
  const editBox = await editButton.boundingBox();
  // 回复操作栏紧凑排布（编辑/重生成/赞/踩一行放下）：宽 36、高保持 44，和点赞用例一致
  expect(editBox?.width).toBeGreaterThanOrEqual(36);
  expect(editBox?.height).toBeGreaterThanOrEqual(44);
  await editButton.click();
  const editor = page.getByRole('textbox', { name: '编辑角色回复' });
  await expect(editor).not.toHaveValue(/\[status\]|\[memory\]|\[choice\]|<details>/);
  await expect(editor).toBeFocused();
  await editor.fill('「换个方向聊。」\n旅人把地图递给你，等待你的选择。');
  const originalViewport = page.viewportSize()!;
  await page.setViewportSize({ width: originalViewport.width, height: 340 });
  await expect(page.getByRole('button', { name: '保存', exact: true })).toBeInViewport();
  await expectMobileLayout(page);
  await page.setViewportSize(originalViewport);

  await preview.screenshot('角色回复就地编辑');
  await expectMobileLayout(page);
  await page.getByRole('button', { name: '保存', exact: true }).click();
  await expect(editor).toHaveCount(0);
  await expect(page.getByText('第 12 轮', { exact: false }).first()).toHaveCount(1);
  await expect(page.getByRole('textbox', { name: '输入消息' })).toHaveValue('我还没发送的内容');
  await page.getByRole('button', { name: '第11轮我的消息操作', exact: true }).click();
  await page.getByRole('button', { name: '编辑消息', exact: true }).click();
  await page.getByRole('textbox', { name: '编辑我的消息' }).fill('不保存这个修改');
  await page.getByRole('button', { name: '取消', exact: true }).click();
  await expect(page.getByText('第 11 轮：我们继续走到这里。', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: '第10轮我的消息操作', exact: true }).click();
  await page.getByRole('button', { name: '编辑消息', exact: true }).click();
  await page.getByRole('textbox', { name: '编辑我的消息' }).fill('我的修改也保存在这一条。');
  await page.getByRole('button', { name: '保存', exact: true }).click();
  await expect(page.getByText('我的修改也保存在这一条。', { exact: true })).toBeVisible();

  await page.getByRole('button', { name: '第11轮我的消息操作', exact: true }).click();
  await page.getByRole('button', { name: '删除这条', exact: true }).click();
  await expect(page.getByTestId('message-delete-confirm')).toContainText('确认吗？');
  await page
    .getByTestId('message-delete-confirm')
    .getByRole('button', { name: '取消', exact: true })
    .click();
  await expect(page.getByTestId('message-delete-confirm')).toHaveCount(0);
  await page.getByRole('button', { name: '删除这条', exact: true }).click();
  await preview.screenshot('轻量删除确认');
  await page.getByRole('button', { name: '确认删除', exact: true }).click();
  await expect(page.getByText('第 11 轮：我们继续走到这里。', { exact: true })).toHaveCount(0);
  await page.reload();
  await expect(page.getByText('第 11 轮：我们继续走到这里。', { exact: true })).toHaveCount(0);
  await expect(page.getByText('「换个方向聊。」', { exact: false }).first()).toHaveCount(1);
  await expect(page.getByRole('button', { name: '第12轮角色回复操作', exact: true })).toHaveCount(
    1
  );
  const stored = (
    await (await request.get(`${previewApiUrl}/api/v1/conversations/${IDS.session}`)).json()
  ).data as import('@miniapp/shared').GetConversationData;
  const edited = stored.messages.find(
    (message: { turn_index: number; role: string }) =>
      message.turn_index === 11 && message.role === 'assistant'
  );
  expect(edited?.content).toContain('[memory]');
  expect(edited?.content).toContain('地点：林间小路');
  expect((await preview.state()).wallet.credits).toBe(3600);
});

test('@chat @chat-edit @layout 保存失败保留编辑输入，可再次保存', async ({ page, preview }) => {
  await preview.scenario('chat-edit-error');
  await page.goto(chatPath);
  await page.getByRole('button', { name: '编辑第12轮角色正文', exact: true }).click();
  const editor = page.getByRole('textbox', { name: '编辑角色回复' });
  await expect(editor).not.toHaveValue(/\[status\]|\[memory\]|\[choice\]|<details>/);
  await editor.fill('保留这段修改，不要丢失。');
  await page.getByRole('button', { name: '保存', exact: true }).click();
  await expect(page.getByTestId('message-inline-editor').getByRole('alert')).toContainText(
    '保存失败'
  );
  await expect(editor).toHaveValue('保留这段修改，不要丢失。');
  await page.getByRole('button', { name: '保存', exact: true }).click();
  await expect(editor).toHaveCount(0);
  await expect(page.getByText('保留这段修改，不要丢失。', { exact: true })).toBeVisible();
  await expectMobileLayout(page);
});

test('@chat @chat-sessions @layout 同角色多段对话可区分，收纳管理不打断聊天', async ({
  page,
  preview,
  request,
}) => {
  await preview.scenario('chat-sessions');
  const listSessions = async () => {
    const response = await request.get(`${previewApiUrl}/api/v1/conversations`);
    expect(response.ok()).toBeTruthy();
    return ((await response.json()) as { data: ListConversationsData }).data.sessions;
  };
  const initial = await listSessions();
  await page.goto(chatPath);
  await page.getByRole('button', { name: '对话记录', exact: true }).click();
  const drawer = page.getByRole('dialog', { name: '对话记录' });
  const row = (id: string) => drawer.getByTestId(`session-row-${id}`);
  const current = row(IDS.session);
  const earlier = row(CHAT_SESSION_IDS.earlier);
  const named = row(CHAT_SESSION_IDS.named);
  const defaultBranch = row(CHAT_SESSION_IDS.branch);
  await expect(current.getByText('当前', { exact: true })).toBeVisible();
  await expect(drawer.getByText('当前', { exact: true })).toHaveCount(1);
  const currentTitle = await current
    .getByRole('button', { name: /^打开对话/ })
    .getAttribute('aria-label');
  const earlierTitle = await earlier
    .getByRole('button', { name: /^打开对话/ })
    .getAttribute('aria-label');
  expect(currentTitle).toContain('11月2日');
  expect(earlierTitle).toContain('11月1日');
  expect(currentTitle).not.toBe(earlierTitle);
  await expect(
    named.getByRole('button', { name: `打开对话：${LONG_SESSION_TITLE}`, exact: true })
  ).toBeAttached();
  await expect(
    row(CHAT_SESSION_IDS.namedBranch).getByRole('button', {
      name: '打开对话：分支 · 雨夜的约定',
      exact: true,
    })
  ).toBeAttached();
  await expect(defaultBranch.getByText('从第20轮分出', { exact: true })).toBeAttached();
  expect((await listSessions()).map(({ id, title }) => ({ id, title }))).toEqual(
    initial.map(({ id, title }) => ({ id, title }))
  );
  expect((await preview.state()).requests.filter(({ method }) => method === 'PATCH')).toHaveLength(
    0
  );
  await expectMobileLayout(page);
  await expect.poll(async () => Math.round((await drawer.boundingBox())?.x ?? -1)).toBe(0);
  await preview.screenshot('同角色多段对话与分支来源');

  await named.getByRole('button', { name: '更多操作', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`session=${IDS.session}`));
  await expect(named.getByRole('button', { name: '取消置顶', exact: true })).toBeVisible();
  await named.getByRole('button', { name: '重命名', exact: true }).click();
  await named.getByRole('textbox', { name: '对话名称', exact: true }).fill('不保存的名字');
  await named.getByRole('button', { name: '取消', exact: true }).click();
  await expect(
    named.getByRole('button', { name: `打开对话：${LONG_SESSION_TITLE}`, exact: true })
  ).toBeVisible();
  expect((await listSessions()).find(({ id }) => id === CHAT_SESSION_IDS.named)?.title).toBe(
    LONG_SESSION_TITLE
  );
  await named.getByRole('button', { name: '更多操作', exact: true }).click();
  await named.getByRole('button', { name: '重命名', exact: true }).click();
  const renamed = '雨停之后，沿着熟悉的小路再出发';
  await named.getByRole('textbox', { name: '对话名称', exact: true }).fill(renamed);
  await named.getByRole('button', { name: '保存', exact: true }).click();
  await expect(
    named.getByRole('button', { name: `打开对话：${renamed}`, exact: true })
  ).toBeVisible();
  expect((await listSessions()).find(({ id }) => id === CHAT_SESSION_IDS.named)?.title).toBe(
    renamed
  );

  await earlier.getByRole('button', { name: '更多操作', exact: true }).click();
  await earlier.getByRole('button', { name: '置顶', exact: true }).click();
  await expect.poll(async () => (await listSessions())[0]?.id).toBe(CHAT_SESSION_IDS.earlier);
  await earlier.getByRole('button', { name: '更多操作', exact: true }).click();
  await expect(earlier.getByRole('button', { name: '取消置顶', exact: true })).toBeVisible();
  await earlier.getByRole('button', { name: '删除', exact: true }).click();
  await expect(earlier.getByText('删除这段对话？', { exact: true })).toBeVisible();
  await earlier.getByRole('button', { name: '取消', exact: true }).click();
  expect((await listSessions()).some(({ id }) => id === CHAT_SESSION_IDS.earlier)).toBeTruthy();
  expect((await preview.state()).requests.filter(({ method }) => method === 'DELETE')).toHaveLength(
    0
  );
  await expect(page).toHaveURL(new RegExp(`session=${IDS.session}`));
  await earlier.getByRole('button', { name: /^打开对话/ }).click();
  await expect(page).toHaveURL(new RegExp(`session=${CHAT_SESSION_IDS.earlier}`));
  await expect(drawer).not.toBeVisible();
  await page.getByRole('button', { name: '对话记录', exact: true }).click();
  await expect(earlier.getByText('当前', { exact: true })).toBeVisible();
  await expect(current.getByText('当前', { exact: true })).toHaveCount(0);
  await expectMobileLayout(page);
  await expect.poll(async () => Math.round((await drawer.boundingBox())?.x ?? -1)).toBe(0);
  await preview.screenshot('重命名置顶与切换后的对话记录');
});

test('@chat-dislike @layout 点踩可直接提交，窄屏提交栏始终可见', async ({ page, preview }) => {
  await page.goto(chatPath);
  await page.getByRole('textbox', { name: '输入消息' }).fill('保留我的聊天草稿');
  const dislike = page.getByRole('button', { name: '不喜欢这条回复', exact: true });
  await dislike.click();
  const dialog = page.getByRole('dialog');
  const submit = dialog.getByRole('button', { name: '提交反馈', exact: true });
  await expect(submit).toBeEnabled();
  await expect(submit).toBeInViewport({ ratio: 1 });
  await preview.screenshot('点踩反馈首屏');
  await submit.click();
  await expect(dialog).not.toBeVisible();
  const recorded = page.getByRole('button', { name: '查看这条回复的反馈', exact: true });
  await expect(recorded).toHaveAttribute('aria-pressed', 'true');
  await expect(recorded).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(page.getByRole('textbox', { name: '输入消息' })).toHaveValue('保留我的聊天草稿');
  await recorded.click();
  await dialog.getByRole('button', { name: '没有性张力', exact: true }).click();
  await dialog.getByRole('textbox').fill('前面说好的事忘记了');
  await dialog.getByRole('button', { name: '关闭反馈', exact: true }).click();
  await recorded.click();
  await expect(dialog.getByRole('textbox')).toHaveValue('前面说好的事忘记了');
  await expect(dialog.getByRole('button', { name: '没有性张力', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true'
  );
  await page.setViewportSize({ width: 320, height: 340 });
  await expect(submit).toBeInViewport({ ratio: 1 });
  await submit.click();
  await expect(dialog).not.toBeVisible();
});

test('@chat-dislike @layout 反馈失败保留草稿，重试与刷新读取同一份记录', async ({
  page,
  preview,
}) => {
  await preview.scenario('chat-like-error');
  await page.goto(chatPath);
  await page.getByRole('button', { name: '不喜欢这条回复', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: '重复啰嗦', exact: true }).click();
  await dialog.getByRole('textbox').fill('总是重复相同的话');
  const submit = dialog.getByRole('button', { name: '提交反馈', exact: true });
  await submit.click();
  await expect(dialog.getByRole('alert')).toContainText('重试');
  await expect(dialog.getByRole('textbox')).toHaveValue('总是重复相同的话');
  const before = await page.request.get(
    `${previewApiUrl}/api/v1/conversations/${IDS.session}/messages/50000000-0000-4000-8000-000000000003/feedback?edit_version=0`
  );
  const first = await before.json();
  await submit.click();
  await expect(dialog).not.toBeVisible();
  await page.reload();
  await page.getByRole('button', { name: '不喜欢这条回复', exact: true }).click();
  await expect(dialog.getByRole('textbox')).toHaveValue('总是重复相同的话');
  await expect(dialog.getByRole('button', { name: '重复啰嗦', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true'
  );
  const after = await page.request.get(
    `${previewApiUrl}/api/v1/conversations/${IDS.session}/messages/50000000-0000-4000-8000-000000000003/feedback?edit_version=0`
  );
  expect((await after.json()).data.feedback.id).toBe(first.data.feedback.id);
  expect((await preview.state()).wallet.credits).toBe(3600);
});

test('@chat @chat-tools @layout 工具箱：点卡头展开，说明收在小问号里，补充设定离开即存', async ({
  page,
  preview,
}) => {
  await page.goto(chatPath);
  await page.getByRole('button', { name: '工具箱', exact: true }).click();
  const sheet = page.getByRole('dialog');
  const notes = sheet.getByRole('button', { name: '补充设定', exact: true });
  const status = sheet.getByRole('button', { name: '状态栏', exact: true });
  await expect(sheet.getByText('夜班调酒师 · 默认', { exact: true })).toBeVisible();

  // 点卡头正中就是展开，不会误点到小问号。
  await status.click();
  await expect(status).toHaveAttribute('aria-expanded', 'true');
  await status.click();
  const help = sheet.getByRole('button', { name: '我的人设说明', exact: true });
  const tip = sheet.getByText('告诉 TA 你是谁。', { exact: false });
  await expect(tip).toHaveCount(0);
  await help.click();
  await expect(tip).toBeVisible();
  await help.click();
  await expect(tip).toHaveCount(0);

  await notes.click();
  const field = sheet.getByRole('textbox', { name: '补充设定', exact: true });
  await field.fill('林晚：对门邻居');
  await field.blur();
  await expect(sheet.getByText('已保存', { exact: false })).toBeVisible();
  await expect(sheet.getByText('林晚', { exact: true })).toBeVisible();
  await expectMobileLayout(page);
  await preview.screenshot('工具箱-对话设置', { fullPage: false });
});

test('@chat @chat-tools @layout 回复要求：作者写的只读展示，开关默认开，关掉后变淡且记住', async ({
  page,
  preview,
}) => {
  await page.goto(chatPath);
  await page.getByRole('button', { name: '工具箱', exact: true }).click();
  const sheet = page.getByRole('dialog');
  const card = sheet.getByRole('region', { name: '回复要求', exact: true });
  const toggle = card.getByRole('switch', { name: '使用作者的回复要求' });
  await expect(toggle).toHaveAttribute('aria-checked', 'true');
  await expect(card.getByText('使用中', { exact: true })).toBeVisible();
  await expect(card.getByText(/^作者设计 ·/)).toBeVisible();
  // 玩家不能改作者的文本：卡里没有输入框。
  await card.getByRole('button', { name: '回复要求', exact: true }).click();
  await expect(card.getByRole('textbox')).toHaveCount(0);
  await expect(card.getByText('林晚说话短', { exact: false })).toBeVisible();
  await card.getByRole('button', { name: '展开', exact: true }).click();
  await expect(card.getByText('涉及回忆时用过去时', { exact: false })).toBeVisible();
  await card.getByRole('button', { name: '回复要求说明', exact: true }).click();
  await expect(card.getByText('不合口味可以关掉', { exact: false })).toBeVisible();
  await expectMobileLayout(page);
  await preview.screenshot('工具箱-回复要求-开', { fullPage: false });

  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
  await expect(card.getByText('作者设计 · 已关闭', { exact: true })).toBeVisible();
  await page.waitForTimeout(300); // 等原文变淡的过渡结束再截图
  await preview.screenshot('工具箱-回复要求-关', { fullPage: false });
  const saved = await page.request.get(
    `${previewApiUrl}/api/characters/${IDS.character}/my-settings`
  );
  expect((await saved.json()).data.reply_guide.off).toBe(true);
});

test('@chat @status-refresh @layout 立即更新：按钮不带价，第一次弹说明卡，之后直接更新', async ({
  page,
  preview,
}) => {
  await preview.scenario('memory-panel');
  await page.goto(chatPath);
  let refreshCalls = 0;
  page.on('request', (request) => {
    if (request.url().endsWith('/status/refresh')) refreshCalls += 1;
  });
  await page.getByRole('button', { name: '打开状态面板' }).click();
  const panel = page.getByRole('dialog', { name: /的状态$/ });
  const update = panel.getByRole('button', { name: '立即更新', exact: true });
  await expect(update).toBeVisible();
  await expect(panel.getByText('VIP', { exact: true })).toHaveCount(0);

  // 价格平时收在标题旁的小问号里
  await panel.getByRole('button', { name: '立即更新怎么收费' }).click();
  await expect(panel.getByText('没更新成功不扣')).toBeVisible();
  await page.waitForTimeout(400); // 等淡入结束再截图
  await preview.screenshot('status-refresh-price-hint', { fullPage: false });
  await page.keyboard.press('Escape');
  await expect(panel.getByText('没更新成功不扣')).toHaveCount(0);
  await expect(panel).toBeVisible();

  // 第一次点：只弹说明卡，不发请求；Esc 先关卡片，面板还在
  await update.click();
  const intro = page.getByRole('dialog', { name: '立即更新' });
  await expect(intro.getByText('每 3 轮自动更新，不花星尘')).toBeVisible();
  await preview.screenshot('status-refresh-intro', { fullPage: false });
  await page.keyboard.press('Escape');
  await expect(intro).toHaveCount(0);
  await expect(panel).toBeVisible();
  expect(refreshCalls).toBe(0);

  // 说过一次之后，再点直接更新
  const refreshed = page.waitForResponse((response) => response.url().endsWith('/status/refresh'));
  await update.click();
  await refreshed;
  await expect(page.getByRole('dialog', { name: '立即更新' })).toHaveCount(0);
  await expect(panel.getByText('记忆：这几轮没有新进展')).toBeVisible();
  expect(refreshCalls).toBe(1);
  await expectMobileLayout(page);
});

test('@chat @status-refresh 星尘不够：底部换成去充值，带回跳与所需星尘', async ({
  page,
  preview,
}) => {
  await preview.scenario('memory-panel-low');
  await page.goto(chatPath);
  await page.evaluate(() =>
    window.localStorage.setItem('st_miniapp_status_refresh_intro_seen', '1')
  );
  await page.getByRole('button', { name: '打开状态面板' }).click();
  const panel = page.getByRole('dialog', { name: /的状态$/ });
  await panel.getByRole('button', { name: '立即更新', exact: true }).click();
  await expect(panel.getByText('星尘不够了')).toBeVisible();
  await expect(panel.getByText('这次没更新成功')).toHaveCount(0);
  await preview.screenshot('status-refresh-low-credits', { fullPage: false });
  await panel.getByRole('button', { name: '去充值 ›' }).click();
  await expect(page).toHaveURL(/\/profile\/recharge\?/);
  const url = new URL(page.url());
  expect(url.searchParams.get('required')).toBe('6');
  expect(url.searchParams.get('returnTo')).toContain(`/chat/${IDS.character}`);
});

test('@growth 进群礼券送免费畅聊：13 轮与体验刚结束两种文案', async ({ page, preview }) => {
  const card = page.locator('[data-growth-prompt="community"]');
  await preview.scenario('growth-community');
  await page.goto(`/chat/${IDS.character}?session=${IDS.session}&from=chats`);
  await expect(card).toBeVisible({ timeout: 15_000 });
  await expect(card).toContainText('3');
  await expect(card).toContainText('天 · 免费畅聊');
  await expect(card).toContainText('进官方社群就送');
  await expect(card).toContainText('体验结束后自动顺延');
  await expect(card).not.toContainText('星尘');
  await preview.screenshot('growth-community-rounds');

  await preview.scenario('growth-community-trial-ended');
  await page.goto(`/chat/${IDS.character}?session=${IDS.session}&from=chats`);
  await expect(card).toBeVisible({ timeout: 15_000 });
  await expect(card).toContainText('免费畅聊已结束');
  await expect(card).toContainText('加入官方群，再送');
  await expect(card.getByRole('button', { name: /立即进群领取/ })).toBeVisible();
  await preview.screenshot('growth-community-trial-ended');
  await card.getByRole('button', { name: '以后再说' }).click();
  await expect(card).toHaveCount(0);
});
