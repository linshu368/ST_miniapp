import { ADVANCED_CARD_LIMITS } from '@miniapp/shared';
import { describe, expect, it } from 'vitest';
import { convertCard, storableJson } from './convert/index.js';
import { splitRegex } from './convert/tavern.js';

const chunshui = (braindance: Record<string, unknown>) => ({
  version: 2,
  ns: 'taberna',
  braindance: { title: '灯塔', systemPrompt: '规则', ...braindance },
});
const fengyue = (extra: Record<string, unknown>) => ({
  ttl: '灯塔',
  labels: [{ id: 1, name: '海边', type: 1 }],
  builtCss: '.a{}',
  ...extra,
});
const codeOf = (run: () => unknown) => {
  try {
    run();
  } catch (error) {
    return (error as { code?: string }).code;
  }
  return 'no error';
};

describe('识别来源', () => {
  it.each([
    ['空对象', {}],
    ['别的 JSON', { items: [1, 2], total: 3 }],
    ['单独的世界书', { entries: [{ keys: ['a'], content: 'b' }] }],
    ['只有名字', { name: '灯塔' }],
  ])('%s 明确拒绝，不产生空卡', (_label, raw) => {
    expect(codeOf(() => convertCard(raw))).toBe('ADVANCED_IMPORT_UNRECOGNIZED');
  });

  it('同时像风月和酒馆的文件按风月处理', () => {
    const raw = fengyue({ name: '灯塔', scenario: '' });
    expect(convertCard(raw).source).toBe('fengyue');
  });
});

describe('春水', () => {
  it('缺少 enabled 的条目和规则是停用的，不能被当成启用', () => {
    const { content } = convertCard(
      chunshui({
        embeddedWorldBook: [{ name: '关' }, { name: '开', enabled: true }],
        textRules: [{ name: '关', pattern: 'a' }],
      })
    );
    expect(content.prompt.world_book.map((entry) => entry.enabled)).toEqual([false, true]);
    expect(content.prompt.text_rules[0]?.enabled).toBe(false);
  });

  it('触发区域和插入位置以复数写法为准，缺省为 1', () => {
    const { content } = convertCard(
      chunshui({
        embeddedWorldBook: [
          { triggerArea: 1, triggerAreas: [2, 4], insertionPosition: 1, insertionPositions: [3] },
          { triggerArea: 3, insertionPosition: 2 },
          {},
        ],
      })
    );
    expect(
      content.prompt.world_book.map((entry) => [entry.triggerAreas, entry.insertionPositions])
    ).toEqual([
      [[2, 4], [3]],
      [[3], [2]],
      [[1], [1]],
    ]);
  });

  it('不认识的条目键原样保留，不认识的顶层内容只计数', () => {
    const { content, notes } = convertCard(
      chunshui({ embeddedWorldBook: [{ futureKey: { a: 1 } }], futureBlock: ['x'], flag: true })
    );
    expect(content.prompt.world_book[0]).toMatchObject({ futureKey: { a: 1 } });
    expect(notes).toEqual([{ kind: 'unknown_fields', count: 1 }]);
  });

  it('区分成对开场白和普通开场白', () => {
    const { content } = convertCard(
      chunshui({ openings: ['开始', '{"id":"1","user":"你好","ai":"欢迎"}', '{随便写的}'] })
    );
    expect(content.display.openings).toEqual([
      { user: '开始', ai: '' },
      { user: '你好', ai: '欢迎' },
      { user: '{随便写的}', ai: '' },
    ]);
  });

  it('文字原样保留，首尾空白和换行不动', () => {
    const text = '\n  第一行\r\n\t第二行  \n';
    const { content } = convertCard(chunshui({ systemPrompt: text, description: text }));
    expect(content.prompt.system_prompt).toBe(text);
    expect(content.display.guide_html).toBe(text);
  });
});

describe('风月', () => {
  it('同一含义有两个别名时取有内容的那个', () => {
    const { content } = convertCard(fengyue({ opening: '', opening_statement: '开始' }));
    expect(content.display.openings).toEqual([{ user: '开始', ai: '' }]);
  });

  it('携带消息数按一问一答换算成轮数', () => {
    const rounds = (count: number) =>
      convertCard(fengyue({ default_msg_count: count })).content.prompt.history_rounds;
    expect([rounds(6), rounds(5), rounds(0), rounds(999)]).toEqual([3, 3, 0, 50]);
  });

  it('还没确认写法的内容只报条数，不猜着转', () => {
    const { content, notes } = convertCard(fengyue({ world_book: [{}, {}], cgb: [{}] }));
    expect(content.prompt.world_book).toEqual([]);
    expect(notes).toEqual([
      { kind: 'cg', count: 1 },
      { kind: 'world_book', count: 2 },
    ]);
  });
});

describe('酒馆', () => {
  it('第一版平铺卡也能导入', () => {
    const { source, content } = convertCard({ name: '灯塔', first_mes: '你来了', scenario: '夜' });
    expect(source).toBe('tavern');
    expect(content.prompt.system_prompt).toBe('## 情景设定\n夜');
  });

  it('拆开正则的修饰符，正文里的斜杠不受影响', () => {
    expect(splitRegex('/<a>(.*?)<\\/a>/gs')).toEqual({ pattern: '<a>(.*?)<\\/a>', flags: 'gs' });
    expect(splitRegex('a/b')).toEqual({ pattern: 'a/b', flags: '' });
  });
});

describe('保护', () => {
  it('超过上限时拒绝，不截断', () => {
    const long = 'a'.repeat(ADVANCED_CARD_LIMITS.textChars + 1);
    expect(codeOf(() => convertCard(chunshui({ systemPrompt: long })))).toBe(
      'ADVANCED_IMPORT_TOO_LARGE'
    );
    const many = Array.from({ length: ADVANCED_CARD_LIMITS.worldBook + 1 }, () => ({}));
    expect(codeOf(() => convertCard(chunshui({ embeddedWorldBook: many })))).toBe(
      'ADVANCED_IMPORT_TOO_LARGE'
    );
  });

  it('去掉数据库存不了的坏字符，表情等正常字符不动', () => {
    expect(storableJson({ 'a\u0000': ['x\u0000y', '😀', '\ud83d'] })).toEqual({
      a: ['xy', '😀', '\uFFFD'],
    });
  });

  it('类型不对的字段当作没有，不报错', () => {
    const { content } = convertCard(
      chunshui({ tags: 'x', openings: {}, assets: [], embeddedWorldBook: [null, 1], language: 5 })
    );
    expect(content.info.tags).toEqual([]);
    expect(content.prompt.world_book).toEqual([]);
  });
});
