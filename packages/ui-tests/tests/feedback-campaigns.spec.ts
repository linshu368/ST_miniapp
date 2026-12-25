import { expectMobileLayout, expect, test } from './fixtures.js';
import { FEEDBACK_IDS } from '../fixtures/feedback-campaigns.js';

test.describe('@feedback 定向反馈收集弹窗', () => {
  test('单份含奖励问卷：校验字数、提交发奖并弹出到账提示、刷新不复弹', async ({
    page,
    preview,
  }) => {
    await preview.scenario('feedback-single');
    const beforeState = await preview.state();

    await page.goto('/characters');
    const dialog = page.locator('[data-feedback-campaign-dialog]');
    await expect(dialog).toBeVisible({ timeout: 10_000 });
    await expect(dialog).toContainText('聊聊你最近的使用体验');
    await expect(dialog).toContainText('+30 星尘');
    await expectMobileLayout(page);

    const submitBtn = dialog.locator('[data-feedback-submit]');
    await expect(submitBtn).toBeDisabled();

    const textarea = dialog.locator('textarea');
    await textarea.fill('太短了');
    await expect(dialog).toContainText('至少填写 10 字');
    await expect(submitBtn).toBeDisabled();

    await textarea.fill('最近对话流畅度提升很明显，希望能增加夜间护眼主题切换。');
    await expect(submitBtn).toBeEnabled();
    await expect(submitBtn).toContainText('提交并领取 +30 星尘');

    await submitBtn.click();
    await expect(dialog).toBeHidden();
    await expect(page.getByRole('status').filter({ hasText: '+30 星尘已到账' })).toBeVisible();

    const afterState = await preview.state();
    expect(afterState.wallet.credits).toBe(beforeState.wallet.credits + 30);

    // 刷新页面不再复弹
    await page.reload();
    await page.waitForTimeout(1_200);
    await expect(dialog).toBeHidden();
  });

  test('多份合并问卷：仅填写第一份提交，第二份自动跳过且不再复弹', async ({ page, preview }) => {
    await preview.scenario('feedback-multi');
    const beforeState = await preview.state();

    await page.goto('/characters');
    const dialog = page.locator('[data-feedback-campaign-dialog]');
    await expect(dialog).toBeVisible({ timeout: 10_000 });
    await expect(dialog).toContainText('2 份问卷');
    await expect(dialog).toContainText('最高 +50 星尘');

    const firstCard = dialog.locator(`[data-feedback-card="${FEEDBACK_IDS.primary}"]`);
    const secondCard = dialog.locator(`[data-feedback-card="${FEEDBACK_IDS.secondary}"]`);
    await expect(firstCard).toBeVisible();
    await expect(secondCard).toBeVisible();

    await firstCard.locator('textarea').fill('回复速度很快，排版清晰好看。');
    const submitBtn = dialog.locator('[data-feedback-submit]');
    await expect(submitBtn).toBeEnabled();
    await expect(submitBtn).toContainText('提交并领取 +30 星尘');

    await submitBtn.click();
    await expect(dialog).toBeHidden();
    await expect(page.getByRole('status').filter({ hasText: '+30 星尘已到账' })).toBeVisible();

    const afterState = await preview.state();
    expect(afterState.wallet.credits).toBe(beforeState.wallet.credits + 30);

    await page.reload();
    await page.waitForTimeout(1_200);
    await expect(dialog).toBeHidden();
  });

  test('无奖励问卷：不显示星尘徽章，提交显示感谢反馈；关闭跳过不再复弹', async ({
    page,
    preview,
  }) => {
    await preview.scenario('feedback-zero-reward');
    await page.goto('/characters');
    const dialog = page.locator('[data-feedback-campaign-dialog]');
    await expect(dialog).toBeVisible({ timeout: 10_000 });
    await expect(dialog).not.toContainText('星尘');

    // 先测直接关闭跳过
    await dialog.locator('[data-feedback-close]').click();
    await expect(dialog).toBeHidden();

    await page.reload();
    await page.waitForTimeout(1_200);
    await expect(dialog).toBeHidden();

    // 重置场景测无奖励提交文案
    await preview.scenario('feedback-zero-reward');
    await page.goto('/characters');
    await expect(dialog).toBeVisible({ timeout: 10_000 });
    await dialog.locator('textarea').fill('最常用的是角色扮演和记忆栏');
    await dialog.locator('[data-feedback-submit]').click();
    await expect(dialog).toBeHidden();
    await expect(page.getByRole('status').filter({ hasText: '感谢反馈' })).toBeVisible();
  });
});
