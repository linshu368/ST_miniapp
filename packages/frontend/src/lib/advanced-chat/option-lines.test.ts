import { describe, expect, it } from 'vitest';
import { cleanOption, looksLikeOptions, optionRun, readOptionLine } from './option-lines';

describe('认编号', () => {
  it.each([
    ['1. 去灯塔', 1, '去灯塔'],
    ['2、去码头', 2, '去码头'],
    ['3） 留在屋里', 3, '留在屋里'],
    ['5️⃣ ✏️ 自己写', 5, '自己写'],
    ['⑤ 问问老人', 5, '问问老人'],
    ['【1】去灯塔', 1, '去灯塔'],
    ['选项2：去码头', 2, '去码头'],
    ['B. 去码头', 2, '去码头'],
    ['三、留在屋里', 3, '留在屋里'],
    ['1. [去灯塔]', 1, '去灯塔'],
    ['👉 1. 【灯塔】沿着石阶往上走', 1, '【灯塔】沿着石阶往上走'],
  ])('%s', (line, order, text) => {
    expect(readOptionLine(line)).toEqual({ order, text });
  });

  it.each(['3 个人站在门口', 'A long road', '一个人走进来', '1.5 公里外', '去灯塔', '2.', ''])(
    '不是编号：%s',
    (line) => {
      expect(readOptionLine(line)).toBeNull();
    }
  );

  it('换行并成一行，单独的图标不会被清空', () => {
    expect(cleanOption('去灯塔\n  看海雾 ')).toBe('去灯塔 看海雾');
    expect(cleanOption('🌊')).toBe('🌊');
  });
});

describe('认一组选项', () => {
  const lines = ['接下来：', '1. 去灯塔', '', '2. 去码头', '3. 留下', '海风很大。'];
  it('从 1 编起、连着的几行，空行不算断开', () => {
    expect(optionRun(lines, 3)).toEqual({ first: 1, last: 4, text: '去码头' });
    expect(optionRun(lines, 0)).toBeNull();
    expect(optionRun(lines, 5)).toBeNull();
  });
  it('只有一条、不从 1 开始、中间缺号、太长的都不算', () => {
    expect(optionRun(['1. 去灯塔', '海风很大'], 0)).toBeNull();
    expect(optionRun(['2. 去码头', '3. 留下'], 0)).toBeNull();
    expect(optionRun(['1. 去灯塔', '3. 留下'], 1)).toBeNull();
    expect(optionRun([`1. ${'长'.repeat(201)}`, '2. 去码头'], 0)).toBeNull();
  });
  it('附近有「选项」这类字样，或者就在回复末尾', () => {
    expect(looksLikeOptions('夜深了。【行 动 选 项】', '海风很大')).toBe(true);
    expect(looksLikeOptions('今天的清单', ' \n')).toBe(true);
    expect(looksLikeOptions('今天的清单', '海风很大')).toBe(false);
    expect(looksLikeOptions(`选项${'字'.repeat(90)}`, '海风很大')).toBe(false);
  });
});
