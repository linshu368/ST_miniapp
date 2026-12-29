import { describe, expect, it } from 'vitest';
import {
  applyEdits,
  assertUsable,
  AssistOutputError,
  dropNewLinks,
  hexTokens,
  readWhole,
} from './edits.js';

const edit = (from: string, to: string) => `<<<<<<< 原文\n${from}\n=======\n${to}\n>>>>>>> 完`;
const reason = (run: () => unknown): string => {
  try {
    run();
  } catch (error) {
    if (error instanceof AssistOutputError) return error.reason;
    throw error;
  }
  return 'ok';
};

describe('把改动套回原内容', () => {
  const page = '<h1>旧标题</h1>\n  <button>开始</button>\n<p>甲</p>\n<p>甲</p>';

  it('多处改动都按改之前的内容定位，没提到的部分一字不动', () => {
    const output = `好的。\n${edit('<button>开始</button>', '<button>出发</button>')}\n${edit('旧标题', '新标题\n<h1>旧标题')}`;
    expect(applyEdits(page, output)).toEqual({
      content: '<h1>新标题\n<h1>旧标题</h1>\n  <button>出发</button>\n<p>甲</p>\n<p>甲</p>',
      edits: 2,
    });
  });

  it('只是行首空格抄错也能对上；改成留空就是删掉', () => {
    expect(
      applyEdits('a {\n    color: red;\n}\nb {}', edit('a {\ncolor: red;\n}', 'a {}')).content
    ).toBe('a {}\nb {}');
    expect(applyEdits('甲\n乙\n丙', '<<<<<<< 原文\n乙\n=======\n>>>>>>> 完').content).toBe(
      '甲\n\n丙'
    );
  });

  it('改动里的特殊替换符号照原样写进去', () => {
    expect(applyEdits('价格 x', edit('价格 x', "价格 $& $1 $'")).content).toBe("价格 $& $1 $'");
  });

  it.each([
    ['有一段对不上', `${edit('旧标题', '新')}\n${edit('没有这句', '新')}`, 'edit_not_found'],
    ['有两处一样', edit('<p>甲</p>', '新'), 'edit_ambiguous'],
    ['两段改同一处', `${edit('旧标题', '一')}\n${edit('旧标', '二')}`, 'edit_overlap'],
    ['最后一段没写完', `${edit('旧标题', '新')}\n<<<<<<< 原文\n<p>`, 'edit_malformed'],
    ['原文留空', edit('', '新'), 'edit_empty'],
    ['改了等于没改', edit('旧标题', '旧标题'), 'unchanged'],
    ['只回了一句话', '抱歉，我不能帮忙。', 'no_edits'],
    ['混进了标记', edit('旧标题', '新\n=======\n新'), 'edit_malformed'],
  ])('%s：整次作废', (_, output, expected) => {
    expect(reason(() => applyEdits(page, output))).toBe(expected);
  });

  it('几万字里只改一处，其余一字不差，也不慢', () => {
    const line = (index: number) => `.part-${index} { color: #${String(index).padStart(6, '0')}; }`;
    const long = Array.from({ length: 6_000 }, (_, index) => line(index)).join('\n');
    const started = performance.now();
    const { content } = applyEdits(long, edit(` ${line(4321)} `, '.part-4321 { color: red; }'));
    expect(content).toBe(long.replace(line(4321), '.part-4321 { color: red; }'));
    expect(performance.now() - started).toBeLessThan(500);
  });
});

describe('从头写', () => {
  it('取代码块里的内容；没有代码块不算', () => {
    expect(readWhole('css', '说明\n```css\nbody {}\n```\n')).toBe('body {}');
    expect(reason(() => readWhole('guide', '```css\nbody {}\n```'))).toBe('no_block');
  });
});

describe('整页色值换算', () => {
  it('只换那组色值，别处的十六进制颜色、已经写对的不动', () => {
    expect(
      hexTokens(
        'body { background: #f4ead2; --background: #ff0000; --card:#fff; --border: 40 30% 50% }'
      )
    ).toBe(
      'body { background: #f4ead2; --background: 0 100% 50%; --card:0 0% 100%; --border: 40 30% 50% }'
    );
    expect(hexTokens('a { --primary: #336699 }')).toBe('a { --primary: 210 50% 40% }');
    expect(hexTokens('a { --my-card: #336699; }')).toBe('a { --my-card: #336699; }');
  });
});

describe('引用整页色值', () => {
  it('直接当颜色用的包上 hsl()；已经包好的、互相赋值的、别的变量不动', () => {
    expect(
      hexTokens(
        'body { --card: var(--background); background: var(--background); color: var(--foreground, #333); border: 1px solid hsl(var(--border) / 0.5); fill: var(--mine) }'
      )
    ).toBe(
      'body { --card: var(--background); background: hsl(var(--background)); color: hsl(var(--foreground)); border: 1px solid hsl(var(--border) / 0.5); fill: var(--mine) }'
    );
  });
});

describe('模型自己编的外部地址', () => {
  it('作者没给过的去掉，给过的留着，内联的图不动', () => {
    const inline = `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg'/%3E")`;
    expect(
      dropNewLinks(
        `@import url('https://fonts.example/a.css');\nbody { background: url("https://made.up/paper.png") repeat, ${inline}; }\n.a { background-image: url(https://mine.example/b.png) }`,
        '背景用 https://mine.example/b.png'
      )
    ).toBe(
      `\nbody { background: none repeat, ${inline}; }\n.a { background-image: url(https://mine.example/b.png) }`
    );
    expect(
      dropNewLinks(
        '<link rel="stylesheet" href="//cdn.example/x.css"><script src="https://cdn.example/x.js"></script><img src="https://mine.example/b.png"><script>go()</script><svg xmlns="http://www.w3.org/2000/svg"></svg>',
        '<img src="https://mine.example/b.png">'
      )
    ).toBe(
      '<img src="https://mine.example/b.png"><script>go()</script><svg xmlns="http://www.w3.org/2000/svg"></svg>'
    );
  });
});

describe('改完还能不能用', () => {
  it('花括号没配对、混进标签的样式不要', () => {
    expect(reason(() => assertUsable('css', '', 'a { color: red; '))).toBe('css_unbalanced');
    expect(reason(() => assertUsable('css', '', 'a::after { content: "}"; } /* } */'))).toBe('ok');
    expect(reason(() => assertUsable('css', '', '<style>a {}</style>'))).toBe('css_has_html');
    expect(reason(() => assertUsable('css', 'a {', 'a { b {} '))).toBe('ok');
  });

  it('脚本写错语法的网页不要；原来就错的、模块脚本不管', () => {
    const page = (code: string, attributes = '') => `<p>x</p><script${attributes}>${code}</script>`;
    expect(reason(() => assertUsable('guide', '', page('go(')))).toBe('script_syntax');
    expect(reason(() => assertUsable('guide', '', page('process.exit(1)')))).toBe('ok');
    expect(reason(() => assertUsable('guide', page('go('), page('go((')))).toBe('ok');
    expect(
      reason(() => assertUsable('guide', '', page('import a from "a"', ' type="module"')))
    ).toBe('ok');
    expect(reason(() => assertUsable('guide', '', '没有网页'))).toBe('html_missing');
  });
});
