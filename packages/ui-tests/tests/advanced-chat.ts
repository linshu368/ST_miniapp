import { randomUUID } from 'node:crypto';
import type { Page } from '@playwright/test';
import { expect, previewApiUrl } from './fixtures.js';

/** 直接用接口导入一张卡，打开它的对话。每次一张新卡，互不影响。 */
export async function openCard(page: Page, card: object): Promise<void> {
  const id = randomUUID();
  const raw = { version: 2, ns: 'taberna', braindance: { title: '雾港灯塔', ...card } };
  const response = await page.request.post(`${previewApiUrl}/api/advanced-cards/import`, {
    data: { id, raw },
  });
  expect(response.ok()).toBe(true);
  await page.goto(`/chat/${id}`);
}
export const input = (page: Page) => page.getByRole('textbox', { name: '输入消息' });
export async function say(page: Page, text: string): Promise<void> {
  await input(page).fill(text);
  await page.getByRole('button', { name: '发送', exact: true }).click();
}
export const lastReply = (page: Page) => page.locator('.bd-ai-msg').last();
export async function replied(page: Page): Promise<void> {
  await expect(page.getByRole('button', { name: '重新生成' })).toBeEnabled();
}
