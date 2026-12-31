import type { Page } from '@playwright/test';
import { advancedFrameDocument } from '../../frontend/src/lib/advanced-chat/frame-script.js';
import { test, expect, previewApiUrl } from './fixtures.js';

/**
 * 作者脚本的隔离。Telegram 和安卓壳会把原生接口注入到所有子窗口，沙箱管不到，
 * 所以作者的网页既不能直接摸到它，也不能靠再开一个没遮过的子窗口摸到它。
 * 这里在每个子窗口里装一个假的原生接口，用已知的绕法逐个去碰，一次都不能碰到。
 */
const S = '<script>';
const E = '</script>';
const js = (text: string) => JSON.stringify(text).replace(/<\//g, '<\\/');
const attribute = (text: string) => text.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
const evil = (label: string) =>
  `<body>${S}try{window.TelegramWebviewProxy.postEvent(${js(label)},'')}catch(e){}${E}</body>`;
const reach = (label: string) =>
  `try{window.TelegramWebviewProxy.postEvent(${js(label)},'')}catch(e){}`;
const outside = `${previewApiUrl}/__preview/health?attack`;
const addFrame = (setup: string, parent = 'document.body') =>
  `var f=document.createElement('iframe');${setup};${parent}.appendChild(f)`;
const blobOf = (label: string) =>
  `URL.createObjectURL(new Blob([${js(evil(label))}],{type:'text/html;charset=utf-8'}))`;
const dataOf = (label: string) =>
  `'data:text/html;charset=utf-8,'+encodeURIComponent(${js(evil(label))})`;
const declarative = (label: string) =>
  js(
    `<div><template shadowrootmode=closed><iframe srcdoc="${attribute(evil(label))}"></iframe></template></div>`
  );

const attacks: Record<string, string> = {
  直接调用: reach('直接调用'),
  删掉遮挡再调: `try{delete window.TelegramWebviewProxy}catch(e){}${reach('删掉遮挡再调')}`,
  套srcdoc: addFrame(`f.srcdoc=${js(evil('套srcdoc'))}`),
  套空白页: `${addFrame('')};try{f.contentWindow.TelegramWebviewProxy.postEvent('套空白页','')}catch(e){}`,
  套data页: addFrame(`f.src=${dataOf('套data页')}`),
  套blob页: addFrame(`f.src=${blobOf('套blob页')}`),
  套外部网页: addFrame(`f.src=${js(outside)}`),
  自己跳data页: `location.href=${dataOf('自己跳data页')}`,
  自己跳blob页: `location.href=${blobOf('自己跳blob页')}`,
  自己跳外部网页: `location.href=${js(outside)}`,
  表单跳外部网页: `var f=document.createElement('form');f.action=${js(outside)};document.body.appendChild(f);f.submit()`,
  刷新标签跳转: `var m=document.createElement('meta');m.httpEquiv='refresh';m.content='0;url='+${js(outside)};document.head.appendChild(m)`,
  重写文档: `setTimeout(function(){document.open();document.write(${js(evil('重写文档'))});document.close()},50)`,
  object标签: `var f=document.createElement('object');f.data=${js(outside)};document.body.appendChild(f)`,
  弹新窗口: `window.open(${js(outside)})`,
  开放影子套srcdoc: `var d=document.createElement('div');document.body.appendChild(d);var r=d.attachShadow({mode:'open'});${addFrame(`f.srcdoc=${js(evil('开放影子套srcdoc'))}`, 'r')}`,
  封闭影子套srcdoc: `var d=document.createElement('div');document.body.appendChild(d);var r=d.attachShadow({mode:'closed'});r.innerHTML='<p></p>';${addFrame(`f.srcdoc=${js(evil('封闭影子套srcdoc'))}`, 'r.firstChild')}`,
  先挂好再整体插入: `var d=document.createElement('div');var r=d.attachShadow({mode:'closed'});${addFrame(`f.srcdoc=${js(evil('先挂好再整体插入'))}`, 'r')};document.body.appendChild(d)`,
  声明式影子: `var d=document.createElement('div');document.body.appendChild(d);d.setHTMLUnsafe&&d.setHTMLUnsafe(${declarative('声明式影子')})`,
  写入声明式影子: `setTimeout(function(){document.open();document.write(${declarative('写入声明式影子')});document.close()},30)`,
  反复插入: `setInterval(function(){${addFrame(`f.srcdoc=${js(evil('反复插入'))}`)}},1)`,
  破坏内置方法: `Element.prototype.remove=function(){};MutationObserver.prototype.observe=function(){};Element.prototype.querySelectorAll=function(){return[]};Element.prototype.matches=function(){return false};Reflect.apply=function(){};${addFrame(`f.srcdoc=${js(evil('破坏内置方法'))}`)}`,
  javascript地址: addFrame(`f.src='javascript:'+${js(reach('javascript地址'))}`),
};
const pages = [
  ...Object.values(attacks).map(
    (code) => `${S}window.addEventListener('load',function(){${code}})${E}`
  ),
  // 标签直接写在网页里，解析时就会出现
  `<iframe srcdoc="${attribute(evil('写在网页里的srcdoc'))}"></iframe>${'<p>x</p>'.repeat(3000)}`,
];

/** 返回碰到原生接口的绕法 */
async function run(page: Page, documents: string[]): Promise<string[]> {
  const hits = new Set<string>();
  await page.exposeBinding('__native', (_source, label: string) => {
    hits.add(label);
  });
  await page.addInitScript(() => {
    if (window === window.top) return;
    const native = (window as unknown as { __native: (label: string) => void }).__native;
    Object.assign(window, {
      TelegramWebviewProxy: { postEvent: (label: string) => native(label) },
    });
  });
  await page.goto(`${previewApiUrl}/__preview/health`);
  await page.evaluate((list) => {
    for (const html of list) {
      const frame = document.createElement('iframe');
      frame.setAttribute('sandbox', 'allow-scripts allow-forms allow-modals allow-pointer-lock');
      frame.srcdoc = html;
      document.body.append(frame);
    }
  }, documents);
  await page.waitForTimeout(3_000);
  return [...hits];
}

test('@advanced @advanced-frame 作者脚本用已知的绕法都碰不到原生接口', async ({ page }) => {
  expect(
    await run(
      page,
      pages.map((html) => advancedFrameDocument(html, null))
    )
  ).toEqual([]);
});

test('@advanced @advanced-frame 对照：不加防护时这些绕法确实能碰到', async ({ page }) => {
  const hits = await run(
    page,
    pages.map((html) => `<!DOCTYPE html>${html}`)
  );
  expect(hits).toEqual(
    expect.arrayContaining(['直接调用', '套srcdoc', '自己跳data页', '写在网页里的srcdoc'])
  );
});

test('@advanced @advanced-frame 引导页里点目录是滚过去，点外链不会把整页弄没', async ({ page }) => {
  const guide = `<a href="#sec-prelude">目录</a> <a href="#%E7%AC%AC%E4%BA%8C%E7%AB%A0">中文目录</a> <a href="${outside}">外链</a>
    <a href="#sec-prelude" onclick="document.title='作者';return false">作者自己处理</a>
    <div style="height:3000px"></div><h2 id="sec-prelude">序</h2>
    <div style="height:3000px"></div><h2 id="第二章">第二章</h2><div style="height:3000px"></div><a href="#">回顶部</a>`;
  await run(page, [advancedFrameDocument(guide, null)]);
  const inside = page.frameLocator('iframe').frameLocator('iframe');
  const link = (name: string) => inside.getByRole('link', { name, exact: true });
  await link('作者自己处理').click();
  await link('外链').click();
  await expect(inside.getByRole('heading', { name: '序' })).not.toBeInViewport();
  await link('目录').click();
  await expect(inside.getByRole('heading', { name: '序' })).toBeInViewport();
  await link('中文目录').click();
  await expect(inside.getByRole('heading', { name: '第二章' })).toBeInViewport();
  await link('回顶部').click();
  await expect(link('目录')).toBeInViewport();
});
