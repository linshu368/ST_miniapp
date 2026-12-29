import { describe, expect, it } from 'vitest';
import { scopeAdvancedCss } from './scope-css';

const scope = (css: string, idPrefix?: string) =>
  scopeAdvancedCss(css, { scope: '#s', idPrefix }).replace(/\s+/g, ' ').trim();

describe('作者 CSS 限定范围', () => {
  it('根选择器落到聊天页，其余都限定在里面', () => {
    expect(scope(':root{--a:1} html body.x > .y{color:red}')).toBe(
      '#s {--a:1} #s.x > .y {color:red}'
    );
    expect(scope('.bd-ai-msg, .a:is(.b, .c) > p{color:red}')).toBe(
      '#s .bd-ai-msg, #s .a:is(.b, .c) > p {color:red}'
    );
    // 名字里带 body 的不是根
    expect(scope('body-box .a{x:1}')).toBe('#s body-box .a {x:1}');
  });

  it('通配清零不抬高优先级', () => {
    expect(scope('*{margin:0}')).toBe(':where(#s) *, :where(#s) {margin:0}');
  });

  it('媒体查询往里改，关键帧和字体原样，外链和认不出的规则去掉', () => {
    expect(scope('@import url(x.css); @media (width>1px){.a{b:c}} @keyframes k{from{a:b}}')).toBe(
      '@media (width>1px) {#s .a {b:c}} @keyframes k {from{a:b}}'
    );
    expect(scope('@scope (html){.a{b:c}} .d{e:f}')).toBe('#s .d {e:f}');
  });

  it('字符串、注释、网址里的括号不会让范围失效', () => {
    const css = `.a{content:"}"; background:url(data:image/svg+xml;utf8,<svg a='}'/>)} /* } */ .b{c:d}`;
    expect(scope(css)).toContain('#s .b {c:d}');
    expect(scope('.a{color:red}} .back{display:none}')).toBe(
      '#s .a {color:red} #s .back {display:none}'
    );
    expect(scope('.a{color:red')).toBe('#s .a {color:red}');
  });

  it('变量简写原样保留', () => {
    expect(scope('.a{background:var(--x);background-size:cover}')).toBe(
      '#s .a {background:var(--x);background-size:cover}'
    );
  });

  it('嵌套照用，但不能借 :has(&) 选到外面', () => {
    expect(scope('.a{&:hover{x:1} .dark & {y:2} .b{z:3}}')).toBe(
      '#s .a {&:hover {x:1}.dark & {y:2}.b {z:3}}'
    );
    expect(scope('.a{c:d; body:has(&) .back{display:none}}')).toBe('#s .a {c:d;}');
    expect(scope('.a{@media print{:is(html:has(&)) .back{x:1}}}')).toBe('#s .a {@media print {}}');
  });

  it('单条消息里的 #id 跟着加前缀，作品 CSS 里的按结尾认', () => {
    expect(scope('#t:is(#u) .a{color:#fff;& #v{x:1}}', 'm1-')).toBe(
      '#s #m1-t:is(#m1-u) .a {color:#fff;& #m1-v {x:1}}'
    );
    expect(scope('#状态:has([href="#x"]) .a{color:#fff}')).toBe(
      '#s [id$="-状态" i]:has([href="#x"]) .a {color:#fff}'
    );
  });
});
