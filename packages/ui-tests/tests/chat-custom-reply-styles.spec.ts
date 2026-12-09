import type { Page } from '@playwright/test';
import { test, expect, chatPath, expectMobileLayout } from './fixtures.js';

async function openCustomize(page: Page) {
  await page
    .getByRole('region', { name: '回复偏好', exact: true })
    .locator('button[aria-expanded]')
    .first()
    .click();
}

const REQUIREMENT = '吻我的时候先很轻，慢慢变重，换气时贴着耳朵喘';

test('@chat @layout 回复风格可以自己加标签：加、选、改、删，最多 5 个', async ({
  page,
  preview,
}) => {
  await page.goto(chatPath);
  await openCustomize(page);
  const styles = page.getByRole('region', { name: '回复风格', exact: true });
  await expect(styles.getByText('可多选', { exact: true })).toBeVisible();

  // 加：具体要求必填，标签名不填就取开头 5 个字；保存后马上选上
  await styles.getByRole('button', { name: '加回复风格' }).click();
  const save = styles.getByRole('button', { name: '保存', exact: true });
  await expect(save).toBeDisabled();
  await expect(styles.getByRole('button', { name: '回复风格说明' })).toHaveAttribute(
    'aria-expanded',
    'false'
  );
  await styles.getByRole('textbox', { name: '具体要求' }).fill(REQUIREMENT);
  await expect(styles.getByText(`${Array.from(REQUIREMENT).length}/300`)).toBeVisible();
  await expectMobileLayout(page);
  await preview.screenshot('自己加回复风格-编辑框');
  await save.click();
  const derived = styles.getByRole('switch', { name: '吻我的时候', exact: true });
  await expect(derived).toBeChecked();
  await expect(styles.getByRole('textbox', { name: '具体要求' })).toHaveCount(0);

  // 选：点名字开关，刷新后仍在
  await derived.click();
  await expect(derived).not.toBeChecked();
  await page.reload();
  await openCustomize(page);
  await expect(styles.getByRole('switch', { name: '吻我的时候', exact: true })).not.toBeChecked();

  // ? 里列出它，标「你加的」，写的是原文
  const explain = styles.getByRole('button', { name: '回复风格说明' });
  if ((await explain.getAttribute('aria-expanded')) !== 'true') await explain.click();
  await expect(styles.getByText('你加的', { exact: true })).toBeVisible();
  await expect(styles.getByText(REQUIREMENT, { exact: true })).toBeVisible();

  // 改：点笔，改名字
  await styles.getByRole('button', { name: '改「吻我的时候」' }).click();
  await expect(explain).toHaveAttribute('aria-expanded', 'false');
  await expect(styles.getByRole('textbox', { name: '具体要求' })).toHaveValue(REQUIREMENT);
  await styles.getByRole('textbox', { name: '标签名' }).fill('慢慢吻');
  await styles.getByRole('button', { name: '保存', exact: true }).click();
  await expect(styles.getByRole('switch', { name: '慢慢吻', exact: true })).toBeVisible();

  // 删
  await styles.getByRole('button', { name: '改「慢慢吻」' }).click();
  await styles.getByRole('button', { name: '删除', exact: true }).click();
  await expect(styles.getByRole('switch', { name: '慢慢吻', exact: true })).toHaveCount(0);

  // 加满 5 个，「＋」变灰
  const add = styles.getByRole('button', { name: '加回复风格' });
  for (const [index, text] of [
    '嘴上推开你',
    '叫我主人',
    '多写喘息',
    '慢一点',
    '别替我说话',
  ].entries()) {
    await add.click();
    await styles.getByRole('textbox', { name: '具体要求' }).fill(`${text}，第 ${index + 1} 条`);
    await styles.getByRole('button', { name: '保存', exact: true }).click();
    await expect(styles.getByRole('textbox', { name: '具体要求' })).toHaveCount(0);
  }
  await expect(add).toBeDisabled();
  await expectMobileLayout(page);
  await styles.scrollIntoViewIfNeeded();
  await preview.screenshot('自己加回复风格-加满', { fullPage: false });

  // 第三次打开：说明不再自动展开；顺带看白天
  await page.addInitScript(() => window.localStorage.setItem('st_miniapp_theme', 'day'));
  await page.reload();
  await openCustomize(page);
  await expect(styles.getByRole('switch', { name: '嘴上推开你', exact: true })).toBeChecked();
  await expect(styles.getByRole('button', { name: '回复风格说明' })).toHaveAttribute(
    'aria-expanded',
    'false'
  );
  await page.waitForTimeout(300); // 等抽屉展开的过渡结束再截图
  await preview.screenshot('自定义-白天', { fullPage: false });
});
