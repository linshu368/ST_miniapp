import {
  ADVANCED_CARD_LIMITS,
  directRegexRunner,
  exportAdvancedCard,
  matchAdvancedWorldBook,
  type AdvancedWorldBookEntry,
} from '@miniapp/shared';
import { describe, expect, it } from 'vitest';
import { convertCard, fieldNames, storableJson } from './convert/index.js';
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

  it('认不出的文件只留字段名，不留作者写的内容', () => {
    const raw = {
      cardName: '灯塔',
      守夜人: '正文',
      setting: { intro: '正文', 'sea side': 1 },
      list: [{ a: 1 }],
    };
    expect(fieldNames(raw)).toEqual(['cardName', 'setting', 'setting.intro', 'list']);
  });
});

const ruleId = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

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

  it('内容分级读 contentRating，受众定位不能当成分级；没填或超出范围为空', () => {
    const rating = (extra: Record<string, unknown>) =>
      convertCard(chunshui(extra)).content.info.content_rating;
    expect([rating({ contentRating: 3 }), rating({ targetAudience: 2 })]).toEqual([3, null]);
    expect(rating({ contentRating: 9 })).toBeNull();
  });

  it('带入世界书分组、推荐问题和快捷指令', () => {
    const group = { id: 'g1', name: '地点', color: '#5B8DEF' };
    const { content, notes } = convertCard(
      chunshui({
        embeddedWorldBook: [{ name: '灯室', categoryId: 'g1' }],
        embeddedWorldBookCategories: [group],
        suggestedQuestions: ['灯为什么不能灭？'],
        shortcutCommands: [{ label: '过一夜', command: '跳到第二天清晨' }],
      })
    );
    expect(content.prompt.world_book_groups).toEqual([group]);
    expect(content.prompt.world_book[0]).toMatchObject({ categoryId: 'g1' });
    expect(content.display.suggested_questions).toEqual(['灯为什么不能灭？']);
    expect(content.display.shortcut_commands).toEqual([
      { label: '过一夜', command: '跳到第二天清晨' },
    ]);
    expect(notes).toEqual([]);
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

describe('日历的导出文件', () => {
  const item = (over: Record<string, unknown>) => ({
    enabled: true,
    triggerWords: ['灯塔'],
    triggerWordsType: 'OR',
    blackListWords: [],
    blackListWordsType: 'OR',
    folder: '',
    priority: 0,
    probability: 100,
    scanDepth: 4,
    triggerRange: ['user', 'assistant'],
    impactRange: ['system'],
    contentMethod: 'single',
    content: '正文',
    ...over,
  });
  const other = (lorebook: unknown[] = [], over: Record<string, unknown> = {}) => ({
    id: '0d1a7f7e-0000-4000-8000-000000000001',
    title: '雾港',
    description: '简介',
    cover: 'abc.webp',
    background: 'https://img.example/b.png',
    introPage: '<!DOCTYPE html><p>引导</p>',
    injectStyles: '.a{color:red}',
    language: 'zh',
    containsNSFW: false,
    totalConversations: 9,
    cardsTags: [{ tag: { name: '海边', cardsCount: 3 } }],
    prompt: { systemPrompt: '设定', headPrompt: '前', rearPrompt: '后', lorebook },
    ...over,
  });
  const entries = (...items: Record<string, unknown>[]) =>
    convertCard(other(items.map(item))).content.prompt.world_book;

  it('各项对应到春水的栏目；只有平台内部编号的图片取不到，要告诉作者', () => {
    const { source, content, notes } = convertCard(other());
    expect(source).toBe('other');
    expect(content.info).toMatchObject({
      title: '雾港',
      summary: '简介',
      tags: ['海边'],
      language: 'zh-CN',
      content_rating: 1,
    });
    expect(content.prompt).toMatchObject({
      system_prompt: '设定',
      pre_prompt: '前',
      post_prompt: '后',
    });
    expect(content.display).toMatchObject({
      guide_html: '<!DOCTYPE html><p>引导</p>',
      custom_css: '.a{color:red}',
      cover: '',
      background_desktop: 'https://img.example/b.png',
    });
    expect(notes).toEqual([{ kind: 'images', count: 1 }]);
  });

  it('世界书的换算和春水导入后再导出的一致', () => {
    const [plain, all, system, user, before, off] = entries(
      { folder: '地点', scanDepth: 0, priority: 9 },
      { triggerWords: ['甲', '乙'], triggerWordsType: 'AND' },
      { triggerRange: ['system'] },
      { triggerRange: ['user'] },
      { impactRange: ['system', 'user'] },
      { enabled: false }
    );
    expect(plain).toMatchObject({
      name: '地点',
      keys: ['灯塔'],
      logic: 2,
      triggerAreas: [3, 4],
      insertionPositions: [1],
      scanDepth: 5,
      priority: 9,
      insertionOrder: 0,
    });
    expect(all).toMatchObject({ keys: ['甲', '乙'], logic: 1 });
    expect([system!.triggerAreas, user!.triggerAreas]).toEqual([[2], [3]]);
    expect(before!.insertionPositions).toEqual([1, 2]);
    expect(off!.enabled).toBe(false);
  });

  it('没写前置词的文件里没有这个字段，照样认得；更新说明不算没带进来', () => {
    const prompt = { systemPrompt: '设定', rearPrompt: '后', lorebook: [] };
    const { source, content, notes } = convertCard(other([], { prompt, changelog: '修了错字' }));
    expect(source).toBe('other');
    expect(content.prompt).toMatchObject({ pre_prompt: '', post_prompt: '后' });
    expect(notes).toEqual([{ kind: 'images', count: 1 }]);
  });

  it('样式里日历的部件名换成我们的，作者自己的类名和酒馆的部件名不动', () => {
    const css = (injectStyles: string) =>
      convertCard(other([], { injectStyles })).content.display.custom_css;
    expect(css('.group.is-assistant > div:first-child,.group.is-user>div:first-child{}')).toBe(
      '.bd-ai-msg,.bd-user-msg{}'
    );
    expect(css('.rili-markdown-renderer p{}')).toBe('.markdown-body p{}');
    expect(
      css('form:has(textarea),form:has(textarea) textarea,form button[type="submit"]:disabled{}')
    ).toBe('.bd-chat-input-wrap,.bd-chat-input-box,.bd-send-btn:disabled{}');
    expect(css('form:has(textarea) textarea::placeholder{}')).toBe(
      '.bd-chat-input-wrap textarea::placeholder{}'
    );
    const own = '.panel.is-user{} .mes_text p{} .platform-form button{}';
    expect(css(own)).toBe(own);
  });

  it('写在同一格里的几个触发词拆开，说到任意一个都会触发', () => {
    const keys = (...triggerWords: string[]) => entries({ triggerWords })[0]!.keys;
    expect(keys('灯塔, 码头，雾港', '船')).toEqual(['灯塔', '码头', '雾港', '船']);
    expect(keys('灯塔、码头;雾港\n灯塔')).toEqual(['灯塔', '码头', '雾港']);
    expect(keys('["灯塔", "码头"]')).toEqual(['灯塔', '码头']);
    expect(keys('灯塔 / 码头')).toEqual(['灯塔', '码头']);
    expect(keys('灯塔 雾 码头')).toEqual(['灯塔', '雾', '码头']);
    // 本来就是一个词的不拆，名字里的符号也不当正则
    expect(keys('New York, 李 明')).toEqual(['New York', '李 明']);
    const [plus] = entries({ triggerWords: ['C+级, 老王(店主)'] });
    expect(plus).toMatchObject({ keys: ['C+级', '老王(店主)'], useRegex: false });
  });

  it('正则不被逗号切断，每轮都带的转成常驻，排除词照样生效', () => {
    const [comma, always, bare, exclude, regexExclude, listExclude] = entries(
      { triggerWords: ['(?:灯.{0,5}塔|雨伞)'] },
      { triggerWords: ['(?s).*'] },
      { triggerWords: ['灯.{0,5}塔'] },
      { triggerWords: ['灯塔'], blackListWords: ['夜', '雨'] },
      { triggerWords: ['(?:灯|塔)'], blackListWords: ['(?:夜|雨)'], blackListWordsType: 'AND' },
      { triggerWords: ['灯塔, 码头'], blackListWords: ['夜, 雨'] }
    );
    const hit = (value: AdvancedWorldBookEntry | undefined, content: string) =>
      matchAdvancedWorldBook([value!], {
        messages: [{ role: 'user', content }],
        systemText: '',
        beforeText: '',
        regex: directRegexRunner,
        random: () => 0,
      }).length > 0;
    expect(comma!.keys).toEqual(['(?:灯.{0,5}塔|雨伞)']);
    expect([hit(comma, '灯火塔'), hit(comma, '伞')]).toEqual([true, false]);
    expect(always!.constant).toBe(true);
    expect([hit(bare, '灯火塔'), hit(bare, '灯')]).toEqual([true, false]);
    expect([hit(exclude, '灯塔'), hit(exclude, '灯塔夜')]).toEqual([true, false]);
    expect([hit(regexExclude, '灯'), hit(regexExclude, '灯雨')]).toEqual([true, false]);
    expect(['码头', '码头有雨'].map((text) => hit(listExclude, text))).toEqual([true, false]);
  });
});

describe('导出再导入', () => {
  it('每一项都逐字相同，包括常驻、副关键词、多个触发区域和不认识的键', () => {
    const { content } = convertCard(
      chunshui({
        summary: '简介\n第二行 ',
        description: '<!DOCTYPE html><p>引导</p>',
        contentRating: 2,
        targetAudience: 1,
        contentWarnings: ['暴力'],
        tags: ['海边', '夜'],
        jailbreakPrompt: '破',
        prePrompt: '前',
        postPrompt: '后',
        outputFormat: '格式',
        cssCompatMode: 'author-wins',
        openings: ['开始', '{"id":"9","user":"","ai":"欢迎"}', '{"id":"9","user":"{a}","ai":""}'],
        suggestedQuestions: ['问'],
        shortcutCommands: [{ label: '名', command: '词' }],
        embeddedWorldBookCategories: [{ id: 'g1', name: '地点', color: '#5B8DEF' }],
        embeddedWorldBook: [
          {
            name: '灯',
            content: 'x',
            enabled: true,
            constant: true,
            keys: ['a'],
            secondaryKeys: ['b'],
            triggerAreas: [2, 4],
            insertionPositions: [1, 3],
            scanDepth: 5,
            probability: 30,
            insertionOrder: 7,
            categoryId: 'g1',
            futureKey: { a: 0 },
          },
          { name: '关', triggerExpression: 'NOT (甲)' },
        ],
        textRules: [
          { id: ruleId(1), name: '第一处', enabled: true, pattern: 'a', first_only: true },
          { id: ruleId(2), name: '全部', layer: 'prompt', target: ['user', 'ai'], pattern: 'b' },
          { id: ruleId(3), kind: 'map', pattern: 'c', map: { event_type: 'say', scope: 'line' } },
          { id: ruleId(4), layer: 'display', pattern: 'd', dialect: 'js', flags: 'gi' },
          { id: ruleId(5), layer: 'display', pattern: 'e', dialect: 'js' },
        ],
        recommendedModel: 'model-x',
        assets: {
          customCss: '.a{}',
          cover: { desktop: 'https://img.example/c.png' },
          background: { mobile: 'https://img.example/b.png' },
        },
      })
    );
    const now = new Date('2026-12-28T00:00:00Z');
    const file = exportAdvancedCard(content, { imageUrl: (ref) => ref, now });
    const again = convertCard(JSON.parse(JSON.stringify(file)) as Record<string, unknown>);
    expect(again).toMatchObject({ source: 'chunshui', notes: [] });
    expect(again.content).toEqual(content);
  });

  it('空白卡也能导出再导入', () => {
    const { content } = convertCard({ braindance: { title: '空' } });
    const file = exportAdvancedCard(content, { imageUrl: (ref) => ref, now: new Date() });
    expect(convertCard(file).content).toEqual(content);
  });
});

describe('风月', () => {
  it('同一含义有两个别名时取有内容的那个', () => {
    const { content } = convertCard(fengyue({ opening: '', opening_statement: '开始' }));
    expect(content.display.openings).toEqual([{ user: '开始', ai: '' }]);
  });

  it('带几条历史由我们的会话记忆决定，原来的设置不带也不提示', () => {
    expect(convertCard(fengyue({ default_msg_count: 6 })).notes).toEqual([]);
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
    expect(splitRegex('a/b')).toEqual({ pattern: 'a/b', flags: 'g' });
  });

  it('只改显示的规则留浏览器写法，会改到模型内容的转成默认写法', () => {
    const script = (findRegex: string, over: Record<string, unknown>) => ({
      findRegex,
      replaceString: '[{{match}}]',
      placement: [1, 2],
      ...over,
    });
    const { content } = convertCard({
      spec: 'chara_card_v2',
      data: {
        name: '灯塔',
        first_mes: '来了',
        extensions: {
          regex_scripts: [
            script('/a.b/gis', { markdownOnly: true }),
            script('/a.b/gis', { promptOnly: true }),
            script('/ab/', {}),
            script('ab', { placement: [5] }),
          ],
        },
      },
    });
    const [shown, sent, once, elsewhere] = content.prompt.text_rules;
    expect(shown).toMatchObject({ pattern: 'a.b', dialect: 'js', flags: 'gis', layer: 'display' });
    expect(sent).toMatchObject({ pattern: '(?is)a.b', dialect: '', flags: '', layer: 'prompt' });
    expect(sent).toMatchObject({ replacement: '[$&]', target: ['ai', 'user'], first_only: false });
    expect(once).toMatchObject({ layer: 'display_and_prompt', enabled: true, first_only: true });
    expect(elsewhere).toMatchObject({ enabled: false });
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
