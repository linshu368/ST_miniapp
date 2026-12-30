import { matchAdvancedWorldBook, directRegexRunner } from '@miniapp/shared';
import { describe, expect, it } from 'vitest';
import { convertCard } from './convert/index.js';
import { fengyueCss } from './convert/fengyue-css.js';

const fengyue = (extra: Record<string, unknown>) => ({
  ttl: '灯塔',
  labels: [{ id: 1, name: '海边', type: 1 }],
  builtCss: '.a{}',
  ...extra,
});

describe('风月：字段', () => {
  it.each([
    ['nm', 'smry', 'intro', 'prpt', 'prefix_txt', 'potx', 'bicss', 'greet_st', 'tg', 'cvr'],
    [
      'app_name',
      'abstract',
      'dsc',
      'pre_prompt',
      'pre_tx',
      'post_text',
      'builtInCss',
      'open_st',
      'tag_list',
      'cvr_url',
    ],
  ])('每次导出换一套名字都认得：%s …', (...names) => {
    const [title, summary, guide, persona, pre, post, css, opening, tags, cover] =
      names as string[];
    const { source, content, notes } = convertCard({
      [title!]: '灯塔',
      [summary!]: '简介',
      [guide!]: '<p>引导</p>',
      [persona!]: '人设',
      [pre!]: '前',
      [post!]: '后',
      [css!]: '.a{}',
      [opening!]: '开始',
      [tags!]: [{ name: '海边' }],
      [cover!]: 'https://img.example/a.png',
      lc: 'zh-Hans',
      // 每张卡里混的几个没用的字段和平台设置，不该吓到人
      tmp_val: 'default',
      ext_cfg: { enabled: true },
      summary_config: { big_prompt: '摘要' },
    });
    expect(source).toBe('fengyue');
    expect(notes).toEqual([]);
    expect(content.info).toMatchObject({
      title: '灯塔',
      summary: '简介',
      tags: ['海边'],
      language: 'zh-CN',
    });
    expect(content.prompt).toMatchObject({
      system_prompt: '人设',
      pre_prompt: '前',
      post_prompt: '后',
    });
    expect(content.display).toMatchObject({
      guide_html: '<p>引导</p>',
      cover: 'https://img.example/a.png',
      openings: [{ user: '开始', ai: '' }],
      origin: 'fengyue',
    });
  });

  it('同一含义有几个别名时取有内容的', () => {
    const { content } = convertCard(fengyue({ opening: '', opening_statement: '开始' }));
    expect(content.display.openings).toEqual([{ user: '开始', ai: '' }]);
  });

  it('没带进来的内容报条数', () => {
    const { notes } = convertCard(fengyue({ world_book: [{}, {}], cgb: [{}], other: '正文' }));
    expect(notes).toEqual([
      { kind: 'cg', count: 1 },
      { kind: 'world_book', count: 2 },
      { kind: 'unknown_fields', count: 1 },
    ]);
  });
});

describe('风月：世界书', () => {
  const entry = (extra: Record<string, unknown>) => ({
    group: '',
    match_type: 2,
    key: '_or_灯塔',
    key_region: 6,
    value: '码头的灯亮着。',
    value_region: 7,
    sort: 0,
    depth: 0,
    probability: 100,
    enable: true,
    ...extra,
  });
  const convert = (extra: Record<string, unknown>) =>
    convertCard(fengyue({ wbook: [entry(extra)] })).content.prompt.world_book[0]!;

  // 期望值是把同样的条目导进春水再导出量出来的
  it.each([
    [0, [1]],
    [1, [1]],
    [2, [2]],
    [4, [3]],
    [5, [1, 3]],
    [7, [1, 2, 3]],
  ])('插入位置 %i', (value_region, positions) => {
    expect(convert({ value_region }).insertionPositions).toEqual(positions);
  });
  it.each([
    [0, [3, 4]],
    [1, [3, 4]],
    [2, [3]],
    [4, [4]],
    [6, [3, 4]],
  ])('触发区域 %i', (key_region, areas) => {
    expect(convert({ key_region }).triggerAreas).toEqual(areas);
  });
  it('触发词、匹配方式、概率、顺序、停用和分组', () => {
    expect(convert({ key: '_or_灯塔@wb@码头' })).toMatchObject({
      keys: ['灯塔', '码头'],
      logic: 2,
    });
    expect(convert({ key: '_and_灯塔@wb@码头' })).toMatchObject({
      keys: ['灯塔', '码头'],
      logic: 1,
    });
    expect(convert({ key: '_or_' }).keys).toEqual([]);
    expect(convert({ match_type: 3 }).useRegex).toBe(true);
    expect(convert({ probability: 0 }).probability).toBe(100);
    expect(convert({ sort: 7, depth: 3, enable: false })).toMatchObject({
      insertionOrder: 7,
      scanDepth: 3,
      enabled: false,
    });
    const { prompt } = convertCard(fengyue({ wb: [entry({ group: '甲' })] })).content;
    expect(prompt.world_book[0]!.categoryId).toBe(prompt.world_book_groups[0]!.id);
  });
  it('玩家提到就触发', () => {
    const hit = (content: string) =>
      matchAdvancedWorldBook([convert({ key: '_or_灯塔@wb@码头' })], {
        messages: [{ role: 'user', content }],
        systemText: '',
        beforeText: '',
        regex: directRegexRunner,
        random: () => 0,
      }).length;
    expect([hit('去码头看看'), hit('回家')]).toEqual([1, 0]);
  });
});

describe('风月：样式', () => {
  const css = (text: string) => fengyueCss(text).replace(/\s+/g, ' ').trim();
  const ai = 'div:where([data-custom-tag="ai"])';

  it('自造标签换成我们显示时的 div，别的标签、类名和内容不动', () => {
    expect(css('ai{--a:1} ai .main-text::before, ai details:last-of-type li{color:red}')).toBe(
      `${ai} {--a:1} ${ai} .main-text::before, ${ai} details:last-of-type li {color:red}`
    );
    expect(css('details:not(ai):nth-child(odd) font[color="ai b"]{content:"ai {}"}')).toBe(
      `details:not(${ai}):nth-child(odd) font[color="ai b"] {content:"ai {}"}`
    );
    expect(css('@media (max-width:9px){ai p{a:b}} @keyframes ai{from{a:b}50%{c:d}}')).toBe(
      `@media (max-width:9px){${ai} p {a:b}} @keyframes ai{from{a:b}50%{c:d}}`
    );
  });

  it('没有要换的规则原样保留，注释也留着', () => {
    const own = '/* 说明 */ .a > p{color:red} details[open]{x:url(data:a;b,{c})}';
    expect(fengyueCss(own)).toBe(own);
    expect(css('/* 气泡 */ #customized-answer-content{a:b}')).toBe('/* 气泡 */ .bd-ai-msg {a:b}');
  });

  it('气泡、正文、模型按钮换成我们的部件，不确定的不动', () => {
    expect(
      css(
        '#customized-question-content, #customized-answer-content-markdown span, #customized-more-button{a:b}'
      )
    ).toBe(
      '.bd-user-msg, .markdown-body[data-role="assistant"] span, #customized-more-button {a:b}'
    );
  });

  it('深色条件挂到第一个元素上', () => {
    expect(css('.dark details summary::after, [data-theme="dark"] .t::before, .a .dark{a:b}')).toBe(
      'details:is(.dark *) summary::after, .t:is(.dark *)::before, .a .dark {a:b}'
    );
  });

  it('输入框的边框落在外框、内边距落在输入框；发送键只取颜色和圆角', () => {
    expect(css('#ai-chat-input{border:1px solid;padding:10px 14px;border-radius:18px}')).toBe(
      '.bd-chat-input-box {border:1px solid;border-radius:18px} .bd-chat-input-box textarea {padding:10px 14px}'
    );
    expect(
      css('#ai-chat-input:focus{box-shadow:0 0 0 3px} #ai-chat-input::placeholder{color:red}')
    ).toBe(
      '#ai-chat-input:focus{box-shadow:0 0 0 3px} .bd-chat-input-box textarea::placeholder {color:red}'
    );
    expect(
      css('#ai-send-button{position:relative;top:-4px;width:32px;color:red;border-radius:9px}')
    ).toBe('.bd-send-btn {color:red;border-radius:9px}');
    expect(css('#ai-send-button svg{width:16px}')).toBe('.bd-send-btn svg {width:16px}');
  });

  it('写坏的样式不报错', () => {
    for (const bad of ['ai{', 'ai', '}}ai{a:b}', 'ai[{', '/* ai', 'ai "x{a:b}'])
      expect(() => fengyueCss(bad)).not.toThrow();
  });
});
