import { deflateRawSync } from 'node:zlib';
import type { Page } from '@playwright/test';
import { test, expect, expectMobileLayout } from './fixtures.js';

const json = (name: string, value: unknown) => ({
  name,
  mimeType: 'application/json',
  buffer: Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)),
});
const work = (extra: object = {}, assets: object = {}) => ({
  version: 2,
  ns: 'taberna',
  braindance: { title: '雾港灯塔', description: '<main>灯塔</main>', assets, ...extra },
});
const pixel = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=',
  'base64'
);

/** 把卡写进 PNG 的 tEXt 块。浏览器解码只认图像块，校验值不影响我们读取。 */
function pngCard(chunks: Array<[string, unknown]>): Buffer {
  const texts = chunks.map(([key, value]) => {
    const body = Buffer.concat([
      Buffer.from(`${key}\0`),
      Buffer.from(Buffer.from(JSON.stringify(value)).toString('base64')),
    ]);
    const head = Buffer.alloc(8);
    head.writeUInt32BE(body.length, 0);
    head.write('tEXt', 4);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([Buffer.from('tEXt'), body])));
    return Buffer.concat([head, body, crc]);
  });
  return Buffer.concat([pixel.subarray(0, 33), ...texts, pixel.subarray(33)]);
}
function crc32(bytes: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/** 只含一个压缩条目的 zip。 */
function charx(name: string, value: unknown): Buffer {
  const plain = Buffer.from(JSON.stringify(value));
  const data = deflateRawSync(plain);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(8, 8);
  local.writeUInt32LE(data.length, 18);
  local.writeUInt32LE(plain.length, 22);
  local.writeUInt16LE(name.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(8, 10);
  central.writeUInt32LE(data.length, 20);
  central.writeUInt32LE(plain.length, 24);
  central.writeUInt16LE(name.length, 28);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(1, 8);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(46 + name.length, 12);
  end.writeUInt32LE(30 + name.length + data.length, 16);
  return Buffer.concat([local, Buffer.from(name), data, central, Buffer.from(name), end]);
}

async function choose(page: Page, file: { name: string; mimeType: string; buffer: Buffer }) {
  await page.getByLabel('选择角色卡文件').setInputFiles(file);
}

test('@advanced @layout @phone 从创作页导入作品文件，图片存好，回到我的创作能看到', async ({
  page,
  preview,
}) => {
  await page.goto('/creation');
  await expect(page.getByRole('heading', { name: '大世界卡' })).toBeVisible();
  await preview.screenshot('高级创作-创作页');
  await page.getByRole('link', { name: '导入现成的卡' }).click();
  await expect(page.getByRole('heading', { name: '导入', exact: true })).toBeVisible();
  await expect(page.getByRole('navigation', { name: '主导航', exact: true })).toHaveCount(0);
  await expectMobileLayout(page);
  await preview.screenshot('高级创作-导入');
  const assets = {
    cover: { desktop: 'https://img.example/cover.png' },
    background: { mobile: 'https://img.example/bg.png' },
  };
  await choose(page, json('作品.json', work({}, assets)));
  await expect(page.getByRole('heading', { name: '导入完成' })).toBeVisible();
  await expect(page.getByRole('heading', { name: '雾港灯塔' })).toBeVisible();
  await expect(page.getByText('没有带入')).toHaveCount(0);
  await expect(page.getByText(/没存下来/)).toHaveCount(0);
  await expectMobileLayout(page);
  await preview.screenshot('高级创作-导入完成');
  await page.getByRole('button', { name: '返回' }).click();
  const card = page.getByRole('article').filter({ hasText: '雾港灯塔' });
  await expect(card.getByText('大世界', { exact: true })).toBeVisible();
  await expect(card.getByRole('link', { name: /试聊/ })).toHaveCount(0);
  await expect(card.getByRole('link', { name: '继续编辑', exact: true })).toHaveAttribute(
    'href',
    /^\/creation\/advanced\/[0-9a-f-]{36}$/
  );
  const paths = (await preview.state()).requests.map((item) => `${item.method} ${item.path}`);
  expect(paths.filter((path) => path.endsWith('/image-transfers'))).toHaveLength(2);
  expect(paths.filter((path) => path.startsWith('PATCH /api/advanced-cards/'))).toHaveLength(1);
});

test('@advanced 导入完成直接预览作品，返回回到我的创作', async ({ page }) => {
  await page.goto('/creation/advanced/import');
  await choose(page, json('作品.json', work()));
  await page.getByRole('button', { name: '预览作品' }).click();
  await expect(page).toHaveURL(/\/chat\/[0-9a-f-]{36}\?session=/);
  await expect(page.locator('iframe[title="引导页"]')).toBeVisible();
  await page.getByRole('button', { name: '返回我的创作' }).click();
  await expect(page.getByRole('article').filter({ hasText: '雾港灯塔' })).toBeVisible();
});

test('@advanced 图片存不下来不算导入失败，没带进来的内容会说明', async ({ page }) => {
  await page.goto('/creation/advanced/import');
  const assets = { cover: { desktop: 'https://img.example/broken.png' } };
  await choose(page, json('作品.json', work({ cg: [1, 2] }, assets)));
  await expect(page.getByRole('heading', { name: '雾港灯塔' })).toBeVisible();
  await expect(page.getByText('没有带入：CG')).toBeVisible();
  await expect(page.getByText('有 1 张图片没存下来，可以在编辑里换')).toBeVisible();
});

test('@advanced PNG 和 CHARX 里的卡都能读出来，PNG 本身作封面', async ({ page, preview }) => {
  await page.goto('/creation/advanced/import');
  const old = { braindance: { title: '旧版' } };
  await choose(page, {
    name: '卡.png',
    mimeType: 'image/png',
    buffer: pngCard([
      ['chara', old],
      ['ccv3', work()],
    ]),
  });
  await expect(page.getByRole('heading', { name: '雾港灯塔' })).toBeVisible();
  const uploads = (await preview.state()).requests.filter(
    (item) => item.path === '/api/creator/covers'
  );
  expect(uploads).toHaveLength(1);

  await page.goto('/creation/advanced/import');
  await choose(page, {
    name: '卡.charx',
    mimeType: 'application/octet-stream',
    buffer: charx('card.json', work({ title: '压缩包里的卡' })),
  });
  await expect(page.getByRole('heading', { name: '压缩包里的卡' })).toBeVisible();
});

test('@advanced 坏文件、普通图片、认不出的文件都有明确提示，不产生空卡', async ({ page }) => {
  await page.goto('/creation/advanced/import');
  const alert = page.getByRole('main').getByRole('alert');
  await choose(page, json('坏的.json', '{"braindance":'));
  await expect(alert).toHaveText('文件内容不完整，请重新导出后再试');
  await choose(page, { name: '照片.png', mimeType: 'image/png', buffer: pixel });
  await expect(alert).toHaveText('这张图片里没有角色卡内容，请选原始的角色卡图片');
  await choose(page, {
    name: '坏的.charx',
    mimeType: 'application/zip',
    buffer: charx('card.json', work()).subarray(0, 60),
  });
  await expect(alert).toHaveText('文件不完整，请改用 PNG 或 JSON');
  await choose(page, json('别的.json', { items: [] }));
  await expect(alert).toHaveText('没认出这个文件，请选春水、日历、风月或酒馆导出的角色卡');
  await page.goto('/creation?tab=created');
  await expect(page.getByText('还没有创作的角色')).toBeVisible();
});
