import { AdminHttpError } from '@miniapp/admin-client';
import type { AdminImportAdvancedCardData } from '@miniapp/shared';
import { describe, expect, it } from 'vitest';
import { importBatch, todayBatch } from './world-card-batch';

const data = (cover_used = true): AdminImportAdvancedCardData => ({
  id: '00000000-0000-4000-8000-000000000001',
  source: 'other',
  created: true,
  public: false,
  cover_used,
  missing: [],
  notes: [],
});

describe('批量导入买来的卡', () => {
  it('封面不重复；用过的换下一张，没用上的留给后面的卡', async () => {
    const sent: string[] = [];
    const { results, stopped } = await importBatch(
      ['甲', '乙', '丙'],
      ['1', '2', '3', '4'],
      async (file, image) => {
        sent.push(file + image);
        if (image === '1') throw new AdminHttpError('用过', 409, 'ADVANCED_COVER_USED');
        return data(file !== '乙');
      }
    );
    expect(sent).toEqual(['甲1', '甲2', '乙3', '丙3']);
    expect(stopped).toBeNull();
    expect(results).toHaveLength(3);
  });

  it('一张卡有问题接着导下一张；连不上、满了上限就停下', async () => {
    const run = (status: number) =>
      importBatch(['甲', '乙'], ['1', '2'], async (file) => {
        if (file === '甲') throw new AdminHttpError('不行', status, null);
        return data();
      });
    expect((await run(422)).results.map((row) => row.error)).toEqual(['不行', undefined]);
    for (const status of [0, 401, 429, 503])
      expect(await run(status)).toEqual({ results: [], stopped: '不行' });
  });

  it('用卡自带的封面时不需要图片', async () => {
    const sent: (string | null)[] = [];
    const run = await importBatch(['甲', '乙'], null, async (_file, image) => {
      sent.push(image);
      return data(false);
    });
    expect(sent).toEqual([null, null]);
    expect(run).toMatchObject({ stopped: null, results: [{ file: '甲' }, { file: '乙' }] });
  });

  it('批次默认是北京时间的今天', () => {
    expect(todayBatch(new Date('2026-12-30T17:00:00Z'))).toBe('2026-12-31');
  });
});
