import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { hashedUuid } from './images.js';

// 批量导入的卡用内容算编号（第 8 版 UUID）。哪个接口的校验不认，这批卡就在哪一步打不开：
// 12-30 就是读对话、开对话、点赞都只认 1～5 版，整批上线后没人能玩。
describe('内容算出来的卡编号', () => {
  it('后端每一处编号校验都认', () => {
    const src = fileURLToPath(new URL('../../', import.meta.url));
    const id = hashedUuid('purchased-card:示例');
    const rejects: string[] = [];
    let checked = 0;
    for (const file of readdirSync(src, { recursive: true, encoding: 'utf8' })) {
      if (!file.endsWith('.ts') || file.endsWith('.test.ts')) continue;
      const found = readFileSync(src + file, 'utf8').matchAll(/\/(\^\[0-9a-f\]\{8\}.*?\$)\/i/g);
      for (const [, pattern] of found) {
        checked += 1;
        if (!new RegExp(pattern!, 'i').test(id)) rejects.push(file);
      }
    }
    expect(checked).toBeGreaterThan(20);
    expect(rejects).toEqual([]);
  });
});
