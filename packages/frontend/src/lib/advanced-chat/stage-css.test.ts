import { describe, expect, it } from 'vitest';
import { scopeStageCss } from './stage-css';

const scope = (css: string, remPx?: number) =>
  scopeStageCss(css, remPx).replace(/\s+/g, ' ').trim();

describe('整张卡的样式管到哪里（照春水实测）', () => {
  it('一般写法只管中间的内容区，点名部件的才管得到顶栏和输入栏', () => {
    expect(scope('button, .x{a:b}')).toBe(
      '#advanced-chat .bd-content-area button, #advanced-chat .bd-content-area .x {a:b}'
    );
    expect(scope('.bd-topbar{a:b} #bd-chat-input{c:d}')).toBe(
      '#advanced-chat .bd-topbar {a:b} #advanced-chat #bd-chat-input {c:d}'
    );
    expect(scope('*{margin:0}')).toBe(
      ':where(#advanced-chat .bd-content-area) *, :where(#advanced-chat .bd-content-area) {margin:0}'
    );
  });

  it('body 只收底色、字色、字体和变量，边距、字号、滚动不收', () => {
    expect(
      scope('body{--panel:#111;padding:20px;font-size:12px;overflow:hidden;background:#eee}')
    ).toBe('#advanced-chat {--panel:#111;} #advanced-chat .bd-immersive {background:#eee;}');
  });

  it('底色和字色一起写了才带进气泡，只写一样的凑不成看得清的颜色', () => {
    expect(scope('body{background:#111;color:#eee}')).toContain(
      '.bd-content-area .bd-ai-msg:not(.advanced-day-bubble) {background-color:#111;color:#eee}'
    );
    expect(scope('body{background:#111}')).not.toContain('.bd-ai-msg');
    expect(scope('body{background:linear-gradient(red,blue);color:#eee}')).not.toContain(
      '.bd-ai-msg'
    );
  });

  it('1rem 按来源平台的大小换算，选择器和媒体查询的条件不动', () => {
    expect(scope('@media (min-width:40rem){.p-1rem{margin:-1rem .5rem calc(1rem+2px)}}', 18)).toBe(
      '@media (min-width:40rem) {#advanced-chat .bd-content-area .p-1rem {margin:-18px 9px calc(18px+2px)}}'
    );
    expect(scope('.a{margin:1rem;--gap-1rem:x}')).toBe(
      '#advanced-chat .bd-content-area .a {margin:1rem;--gap-1rem:x}'
    );
  });
});
