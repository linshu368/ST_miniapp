import { randomUUID } from 'node:crypto';
import type { Page } from '@playwright/test';
import { input, lastReply, openCard, replied, say } from './advanced-chat.js';
import { test, expect, expectMobileLayout, previewApiUrl } from './fixtures.js';

const GUIDE = `<!DOCTYPE html><html><head><style>body{margin:0;padding:24px;font:16px sans-serif;background:#223;color:#fff}input,button{font:inherit;display:block;margin:12px 0;padding:10px;width:100%;box-sizing:border-box}</style></head>
<body><h1>雾港灯塔</h1><input id="who" placeholder="你的称呼"><button onclick="navigator.clipboard.writeText('照着回复：你好，'+document.getElementById('who').value)">复制开始</button><p style="height:1200px">往下还有内容</p></body></html>`;

/** 作者的内容会让控制台有报错，但 React 自己的警告（重复标识等）说明是我们写错了 */
const reactWarnings: string[] = [];
test.beforeEach(({ page }) => {
  reactWarnings.length = 0;
  page.on('console', (message) => {
    // 网页版用 React 18，开发模式不认识共用开场图上的 fetchPriority；线上不会有这条
    if (message.text().includes('fetchPriority')) return;
    if (message.type() === 'error' && message.text().startsWith('Warning:'))
      reactWarnings.push(message.text().slice(0, 300));
  });
});
test.afterEach(() => expect(reactWarnings).toEqual([]));

test('@advanced @advanced-chat @layout 引导页填写、复制、开局，只发一次', async ({
  page,
  preview,
}) => {
  await openCard(page, { description: GUIDE });
  const guide = page.frameLocator('iframe[title="引导页"]').frameLocator('iframe');
  await guide.locator('#who').fill('旅人');
  await expect(page.getByText('选择开场白')).toHaveCount(0);
  await expectMobileLayout(page);
  await preview.screenshot('高级对话-引导页');
  await guide.getByRole('button', { name: '复制开始' }).click();
  await expect(page.getByText('已复制开始信息')).toBeVisible();
  await preview.screenshot('高级对话-引导页复制后');
  await page.getByRole('button', { name: '发送并开始游戏' }).click();
  await replied(page);
  await expect(page.locator('.bd-user-msg')).toContainText('你好，旅人');
  await expect(lastReply(page)).toContainText('你好，旅人');
  await expect(page.locator('iframe[title="引导页"]')).toHaveCount(0);
  const sent = (await preview.state()).requests.filter((item) => item.path.endsWith('/messages'));
  expect(sent).toHaveLength(1);
});

test('@advanced @advanced-chat 开局没发出去，引导页填的内容还在，可以再发', async ({ page }) => {
  await openCard(page, { description: GUIDE });
  const guide = page.frameLocator('iframe[title="引导页"]').frameLocator('iframe');
  await guide.locator('#who').fill('旅人');
  await guide.getByRole('button', { name: '复制开始' }).click();
  await page.route('**/messages', (route) => route.abort(), { times: 1 });
  await page.getByRole('button', { name: '发送并开始游戏' }).click();
  // 失败后消息收回，引导页原样回来
  await expect(page.locator('.bd-user-msg')).toHaveCount(0);
  await expect(page.locator('iframe[title="引导页"]')).toBeVisible();
  await expect(guide.locator('#who')).toHaveValue('旅人');
  await page.getByRole('button', { name: '发送并开始游戏' }).click();
  await replied(page);
  await expect(page.locator('.bd-user-msg')).toHaveCount(1);
});

test('@advanced @advanced-chat 收起引导页后直接打字开始，也能再展开', async ({ page }) => {
  await openCard(page, { description: GUIDE });
  await page.getByRole('button', { name: '收起', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: '收起', exact: true }).click();
  await expect(page.getByText('引导页已收起，直接在下方输入即可开始对话')).toBeVisible();
  await page.getByRole('button', { name: '展开引导' }).click();
  await expect(page.locator('iframe[title="引导页"]')).toBeVisible();
  await say(page, '我直接说第一句');
  await replied(page);
  await expect(lastReply(page)).toContainText('收到第一句：我直接说第一句');
});

test('@advanced @advanced-chat @layout 选开场白开局，按编号发送，角色名换成作品名', async ({
  page,
  preview,
}) => {
  await openCard(page, {
    openings: [
      { user: '我推开{{char}}的门。', ai: '灯亮了。' },
      { user: '我在码头等船。', ai: '' },
      { user: '', ai: '只写了回复的开场。' },
    ],
  });
  await expect(page.getByRole('heading', { name: '选择开场白' })).toBeVisible();
  await expectMobileLayout(page);
  await preview.screenshot('高级对话-选择开场白');
  const request = page.waitForRequest((item) => item.url().endsWith('/messages'));
  await page.getByRole('button', { name: /我推开雾港灯塔的门/ }).click();
  expect((await request).postDataJSON()).toMatchObject({ opening_index: 0 });
  await replied(page);
  await expect(page.locator('.bd-user-msg')).toContainText('我推开雾港灯塔的门。');

  // 只写了 AI 回复的，点了就把那段当作玩家的话发出去
  await openCard(page, { openings: [{ user: '', ai: '只写了回复的开场。' }] });
  await page.getByRole('button', { name: '只写了回复的开场。' }).click();
  await replied(page);
  await expect(page.locator('.bd-user-msg')).toContainText('只写了回复的开场。');
});

test('@advanced @advanced-chat @layout 面板、表格、样式照作者的显示，脚本和表单不生效', async ({
  page,
  preview,
}) => {
  await openCard(page, {
    assets: {
      customCss:
        ':root{--ink:rgb(10, 120, 90)} body{background:rgb(250, 240, 230)} .bd-ai-msg .panel{color:var(--ink)} * {letter-spacing:0} button[aria-label^="返回"]{display:none!important} #bag{border-left:7px solid} .panel{body:has(&) button{display:none!important}}',
    },
  });
  await expect(page.getByText('没有开场白，直接说第一句')).toBeVisible();
  await say(
    page,
    '照着回复：灯塔里**很暖**。\n\n<details open class="panel" id="bag"><summary>行囊</summary>\n\n- 地图\n- 提灯\n\n<img src=x onerror="window.__pwned=1"><script>window.__pwned=1</script><form><input type="text"><input type="checkbox" checked></form></details>\n\n| 物品 | 数量 |\n|---|---|\n| 船票 | 1 |\n\n## 船舱\n\n<status "雾" =1>**平静**</status>\n\n<my-panel class="panel">**雾**</my-panel>\n\n<a href="#bag">回到行囊</a>'
  );
  await replied(page);
  const reply = lastReply(page);
  await expect(reply.locator('strong').first()).toHaveText('很暖');
  await expect(reply.locator('details.panel')).toHaveCSS('color', 'rgb(10, 120, 90)');
  await expect(reply.locator('details li')).toHaveText(['地图', '提灯']);
  await expect(reply.locator('td').first()).toHaveText('船票');
  await expect(reply.locator('h4')).toHaveText('船舱');
  await expect(reply.locator('[data-custom-tag="status"] strong')).toHaveText('平静');
  await expect(reply.locator('div.panel[data-custom-tag="my-panel"] strong')).toHaveText('雾');
  await expect(reply.locator('details.panel')).toHaveCSS('border-left-width', '7px');
  await expect(reply.locator('input')).toHaveCount(2);
  await expect(reply.locator('form, script, iframe')).toHaveCount(0);
  expect(await page.evaluate(() => (window as { __pwned?: number }).__pwned)).toBeUndefined();
  await expect(page.locator('.bd-immersive')).toHaveCSS('background-color', 'rgb(250, 240, 230)');
  // 作者的 CSS 藏不掉返回键
  await expect(page.getByRole('button', { name: /^返回/ })).toBeVisible();
  const url = page.url();
  await reply.getByRole('link', { name: '回到行囊' }).click();
  expect(page.url()).toBe(url);
  await expectMobileLayout(page);
  await preview.screenshot('高级对话-作者样式');
});

test('@advanced @advanced-chat 作者只写深色底、给所有按钮加内边距，只影响中间，顶栏和输入栏不变', async ({
  page,
}) => {
  await page.addInitScript(() => localStorage.setItem('st_miniapp_theme', 'day'));
  await openCard(page, {
    assets: { customCss: 'body{background:#120c10} button{padding:8px 20px;background:#c55}' },
  });
  await say(page, '照着回复：你好');
  await replied(page);
  await expect(page.locator('html')).not.toHaveClass(/dark/);
  const painted = {
    page: 'rgb(18, 12, 16)',
    light: 'rgb(235, 230, 224)',
    button: 'rgb(204, 85, 85)',
  };
  await expect(page.locator('.bd-immersive')).toHaveCSS('background-color', painted.page);
  await expect(page.locator('.bd-immersive')).toHaveCSS('color', painted.light);
  await expect(lastReply(page).getByRole('button', { name: '复制' })).toHaveCSS(
    'background-color',
    painted.button
  );
  for (const name of ['新对话', '对话记录', '设置', '继续剧情']) {
    const button = page.getByRole('button', { name, exact: true });
    await expect(button).not.toHaveCSS('background-color', painted.button);
    await expect(button).not.toHaveCSS('color', painted.light);
  }
  await page.evaluate(() => document.documentElement.classList.add('dark'));
  await expect(page.locator('.bd-immersive')).not.toHaveAttribute('style', /235/);
});

test('@advanced @advanced-chat 点回复里的选项，文字填进输入框，由玩家自己发', async ({ page }) => {
  await openCard(page, {});
  await say(
    page,
    '照着回复：<details open><summary>选项</summary><div data-action="append-textinput" data-value="去码头"><span>1</span><b>码头</b></div><div data-action="append-textinput">回灯塔</div></details>'
  );
  await replied(page);
  await lastReply(page).getByText('码头', { exact: true }).click();
  await expect(input(page)).toHaveValue('去码头');
  // 没写 data-value 的用显示的文字；已经填了的接在后面
  await lastReply(page).getByText('回灯塔').click();
  await expect(input(page)).toHaveValue('去码头\n回灯塔');
  await expect(page.locator('.bd-user-msg')).toHaveCount(1);
});

test('@advanced @advanced-chat @layout 回复里的完整网页独立显示，高度跟着内容走', async ({
  page,
  preview,
}) => {
  await openCard(page, {});
  await say(
    page,
    '照着回复：窗外起雾了。\n\n<!DOCTYPE html><html><head><style>body{background:#234;color:#fff;padding:20px}main{height:50vh}</style></head><body><main id="m">雾中的信</main><button onclick="this.remove();document.getElementById(\'m\').insertAdjacentHTML(\'afterend\',\'<p style=height:500px>信的内容</p>\')">拆开</button><script>localStorage.setItem("k","能存");document.getElementById("m").textContent+=localStorage.getItem("k")</script></body></html>'
  );
  const outer = page.locator('.bd-ai-msg iframe');
  // 网页写完之前只看得到前面的正文，看不到半截代码
  await expect(lastReply(page)).toContainText('窗外起雾了。');
  await expect(page.getByText('<!DOCTYPE')).toHaveCount(1);
  await replied(page);
  const inner = page.frameLocator('.bd-ai-msg iframe').frameLocator('iframe');
  await expect(inner.locator('#m')).toHaveText('雾中的信能存');
  await expect.poll(async () => (await outer.boundingBox())!.height).toBeLessThan(400);
  await inner.getByRole('button', { name: '拆开' }).click();
  await expect.poll(async () => (await outer.boundingBox())!.height).toBeGreaterThan(500);
  await expect.poll(async () => (await outer.boundingBox())!.height).toBeLessThan(900);
  await preview.screenshot('高级对话-独立小网页');

  // 字号调大，小网页跟着放大，里面点开的东西还在
  const height = (await outer.boundingBox())!.height;
  await page.getByRole('button', { name: '设置', exact: true }).click();
  await page.getByRole('tab', { name: '外观' }).click();
  await page.getByRole('slider', { name: '字体大小' }).fill('120');
  await expect
    .poll(async () => Math.round(((await outer.boundingBox())!.height / height) * 10))
    .toBe(12);
  await expect(inner.getByText('信的内容')).toHaveCount(1);
});

/** 一条只改显示的文本规则 */
const rule = (pattern: string, replacement: string, target = ['ai']) => ({
  id: randomUUID(),
  name: '',
  enabled: true,
  target,
  layer: 'display',
  pattern,
  dialect: '',
  flags: '',
  first_only: false,
  replacement,
});

test('@advanced @advanced-chat 显示规则按作者写的替换；会卡死的规则跳过，页面照常', async ({
  page,
}) => {
  test.setTimeout(60_000);
  await openCard(page, {
    text_rules: [
      rule('<心情>([\\s\\S]*?)</心情>', '<div class="mood">心情：$1</div>'),
      rule('^我', '旅人', ['user']),
    ],
  });
  await say(page, '我来了。照着回复：她笑了。\n\n<心情>**开心**</心情>');
  await replied(page);
  await expect(lastReply(page).locator('.mood')).toHaveText('心情：开心');
  await expect(page.locator('.bd-user-msg .chat-prose')).toContainText('旅人来了。');

  await openCard(page, { text_rules: [rule('(a+)+$', 'x')] });
  await say(page, `照着回复：${'a'.repeat(40)}!`);
  await replied(page);
  await expect(lastReply(page)).toContainText('a'.repeat(40));
});

test('@advanced @advanced-chat @layout 编辑整条原文、重新生成、删除、换引擎', async ({
  page,
  preview,
}) => {
  await openCard(page, {});
  await say(page, '照着回复：开头。\n\n<details open><summary>面板</summary>旧内容</details>');
  await replied(page);
  await lastReply(page).getByRole('button', { name: '编辑' }).click();
  const editor = page.getByRole('textbox', { name: '编辑角色回复' });
  await expect(editor).toHaveValue(/<details open><summary>面板<\/summary>旧内容<\/details>/);
  await editor.fill('开头。\n\n<details open><summary>面板</summary>新内容</details>');
  await page.getByRole('button', { name: '保存' }).click();
  await expect(lastReply(page).locator('details')).toHaveText('面板新内容');

  await page.getByRole('button', { name: '重新生成' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '继续' }).click();
  await expect(lastReply(page).locator('details')).toHaveText('面板旧内容');
  await replied(page);

  await page.getByRole('button', { name: /展开引擎选择/ }).click();
  await expect(page.getByRole('dialog', { name: '引擎选择' })).toBeVisible();
  await page.keyboard.press('Escape');

  await page.locator('.bd-user-msg').getByRole('button', { name: '删除' }).click();
  await page.getByRole('button', { name: '确认删除' }).click();
  await expect(page.locator('.bd-user-msg')).toHaveCount(0);
  await expect(page.locator('.bd-ai-msg')).toHaveCount(1);
});

test('@advanced @advanced-chat 贴屏面板能盖住顶栏；聊久了只留屏幕附近的消息', async ({ page }) => {
  test.setTimeout(90_000);
  await openCard(page, {});
  for (let turn = 1; turn <= 5; turn += 1) {
    await say(
      page,
      `照着回复：第${turn}段。\n\n<div class="hud" style="position:fixed;top:0;right:0;width:40px;height:40px;background:red">${turn}</div>\n\n<div style="height:900px">高内容</div>`
    );
    await replied(page);
  }
  const box = await page.locator('.hud').last().boundingBox();
  expect(box).toMatchObject({ y: 0, width: 40 });
  // 早先几轮的面板跟着消息一起卸载，不会全叠在屏幕上
  await expect.poll(() => page.locator('.hud').count()).toBeLessThanOrEqual(3);
  const list = page.locator('.chat-scroll');
  await list.evaluate((node) => node.scrollTo({ top: 0 }));
  // 窄屏上玩家那句就占满一屏，回复在屏幕下面，所以看的是第一条
  await expect(page.getByText('第1段。').first()).toBeInViewport();
  await expect(page.getByText('第1段。').last()).toBeAttached();
  await page.getByRole('button', { name: '回到底部' }).click();
  await expect(page.getByText('第5段。').last()).toBeAttached();
});

/** 消息区里：离最底还有多远、最后一条回复的开头离上沿多远 */
const place = (page: Page) =>
  page.locator('.chat-scroll').evaluate((node) => ({
    below: Math.round(node.scrollHeight - node.scrollTop - node.clientHeight),
    start: Math.round(
      Array.from(node.querySelectorAll('.bd-ai-msg')).at(-1)!.getBoundingClientRect().top -
        node.getBoundingClientRect().top
    ),
  }));

test('@advanced @advanced-chat @layout 长回复停在开头，从头往下读；短的照旧跟到最底', async ({
  page,
}) => {
  // 首字一出来就是一大块：等待气泡撤掉的瞬间页面变矮，浏览器会把滚动位置往回收，不能当成玩家往上翻
  await openCard(page, {
    text_rules: [rule('#', '<div style="height:1500px">画面</div>')],
  });
  for (let turn = 1; turn <= 2; turn += 1) {
    await say(page, `照着回复：#第${turn}段。`);
    await replied(page);
    await expect(lastReply(page)).toContainText(`第${turn}段。`);
    await expect.poll(async () => (await place(page)).start).toBeLessThanOrEqual(24);
    expect((await place(page)).start).toBeGreaterThanOrEqual(0);
  }
  // 输入栏上的箭头：往下到底；往上先回这一条的开头，再点去上一条
  const up = page.getByRole('button', { name: '回到这条开头' });
  await page.getByRole('button', { name: '回到底部' }).click();
  await expect.poll(async () => (await place(page)).below).toBeLessThanOrEqual(2);
  await up.click();
  await expect.poll(async () => Math.abs((await place(page)).start)).toBeLessThanOrEqual(24);
  await up.click();
  await expect.poll(async () => (await place(page)).start).toBeGreaterThan(24);
  await page.getByRole('button', { name: '回到底部' }).click();
  await expect.poll(async () => (await place(page)).below).toBeLessThanOrEqual(2);
  // 续写的新内容接在末尾，不会跳回这一条的开头
  await page.getByRole('button', { name: '续写' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '继续' }).click();
  await expect(page.getByText('接着写的新内容。')).toBeInViewport();
  await replied(page);
  await expect(page.getByText('接着写的新内容。')).toBeInViewport();

  await page.locator('.chat-scroll').evaluate((node) => node.scrollTo({ top: 0 }));
  await page.getByRole('button', { name: '继续剧情' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '继续' }).click();
  await expect(lastReply(page)).toContainText('雨停了，剧情继续。');
  await replied(page);
  await expect.poll(async () => (await place(page)).below).toBeLessThanOrEqual(2);
});

test('@advanced @advanced-chat 还在写的时候自己往下翻，不会被拽着走', async ({ page }) => {
  await openCard(page, {});
  const list = page.locator('.chat-scroll');
  const long = Array.from({ length: 90 }, (_, i) => `第${i}夜，雾从海面漫上来，灯还亮着。`);
  await say(page, `照着回复：${long.join('\n\n')}`);
  await expect(lastReply(page)).toContainText('第25夜');
  expect((await place(page)).start).toBeLessThanOrEqual(24);
  await list.evaluate((node) => node.scrollBy({ top: 200 }));
  const reading = await list.evaluate((node) => node.scrollTop);
  await expect(page.getByPlaceholder('对方正在回复')).toBeVisible();
  await replied(page);
  expect(Math.abs((await list.evaluate((node) => node.scrollTop)) - reading)).toBeLessThanOrEqual(
    2
  );
});

test('@advanced @advanced-chat @layout 不开放思考：发出去的是关，也不显示思考；等的时候有计时', async ({
  page,
  preview,
}) => {
  const hold = (value: boolean) =>
    page.request.post(`${previewApiUrl}/__preview/reply`, { data: { hold: value } });
  await openCard(page, {});
  await hold(true);
  const sent = page.waitForRequest((request) => /\/messages$/.test(request.url()));
  await say(page, '照着回复：灯亮了。');
  expect((await sent).postDataJSON()).toMatchObject({ thinking_enabled: false });
  await expect(lastReply(page)).toContainText(/正在回复 · [1-9]\d* 秒/);
  await expectMobileLayout(page);
  await preview.screenshot('高级对话-等待回复');
  await hold(false);
  await replied(page);
  await expect(lastReply(page)).toContainText('灯亮了。');
  await expect(lastReply(page)).not.toContainText('正在回复');
  await expect(page.locator('.chat-scroll')).not.toContainText(/思考|准备一个自然的回应/);
  await page.getByRole('button', { name: '设置', exact: true }).click();
  await page.getByRole('tab', { name: '模型', exact: true }).click();
  await expect(page.getByRole('switch', { name: '回复完成提示音' })).toBeVisible();
  await expect(page.getByRole('switch', { name: /思考/ })).toHaveCount(0);
});

test('@advanced @advanced-chat @layout 正文包在容器里也边写边出来；草稿不露，点开的面板不会自己合上', async ({
  page,
  preview,
}) => {
  // 浅色面板在夜间会换字色，换过的面板也不能当成变了重新画
  await openCard(page, { assets: { customCss: 'details{background:rgb(255,240,245)}' } });
  const filler = Array.from(
    { length: 60 },
    (_, i) => `<p>灯塔第${i}夜，雾从海面漫上来，码头没有人说话。</p>`
  );
  const reply = [
    '<!--<think>草稿甲',
    '<div>草稿乙</div></think>--><div class="story">',
    '<p>第一段写好了。</p>',
    '<details><summary>随身物品</summary>一盏灯</details>',
    ...filler,
    '</div>',
  ].join('\n\n');
  await say(page, `照着回复：${reply}`);
  const story = lastReply(page).locator('.story');
  await expect(story.getByText('第一段写好了。')).toBeVisible();
  await story.getByText('随身物品').click();
  await expect(page.getByPlaceholder('对方正在回复')).toBeVisible();
  await expect(lastReply(page)).not.toContainText('草稿');
  await expect(story.getByText('一盏灯')).toBeVisible();
  await replied(page);
  await expect(story.getByText('一盏灯')).toBeVisible();
  await expect(story).toContainText('灯塔第59夜');
  await expect(lastReply(page)).not.toContainText('草稿');
  // 面板里的裸文字不贴着左边框；模型每段写成 <p> 时段与段之间留得出空
  const inset = await story.locator('details').evaluate((node) => {
    const range = document.createRange();
    range.selectNodeContents(node.lastChild!);
    return range.getBoundingClientRect().left - node.getBoundingClientRect().left;
  });
  expect(inset).toBeGreaterThanOrEqual(12);
  await story.getByText('第一段写好了。').scrollIntoViewIfNeeded();
  await expectMobileLayout(page);
  await preview.screenshot('高级对话-边写边显示');

  // 春水实测：最外层只有 <div> 紧挨着排，其余都像正文一样隔开一大段
  await say(
    page,
    '照着回复：正文一。\n\n正文二。\n\n<p>前一段。</p>\n<p>后一段。</p>\n<section>小节。</section>\n<div>画面甲。</div>\n<div>画面乙。</div>'
  );
  await replied(page);
  const boxes = await Promise.all(
    ['正文一。', '正文二。', '前一段。', '后一段。', '小节。', '画面甲。', '画面乙。'].map((text) =>
      lastReply(page).getByText(text).boundingBox()
    )
  );
  const gaps = boxes.slice(1).map((box, i) => box!.y - boxes[i]!.y - boxes[i]!.height);
  [18, 18, 18, 18, 0, 0].forEach((gap, i) => expect(gaps[i]).toBeCloseTo(gap, 0));
});

test('@advanced @advanced-chat 这一轮没写出来时说清楚，可以重新生成', async ({ page, preview }) => {
  await preview.scenario('chat-error');
  await openCard(page, {});
  await say(page, '你好');
  await expect(lastReply(page)).toContainText('这一轮没写出来，可以重新生成。本次未扣星尘。');
  await expect(page.getByRole('button', { name: '重新生成' })).toBeEnabled();
});

test('@advanced @advanced-chat @layout 重新生成后旧的一版还在，左右切换，刷新后停在选的那版', async ({
  page,
  preview,
}) => {
  await openCard(page, {});
  await say(page, '照着回复：第一版。');
  await replied(page);
  await expect(page.getByRole('button', { name: '上一版' })).toHaveCount(0);
  await page.locator('.bd-user-msg').getByRole('button', { name: '编辑' }).click();
  await page.getByRole('textbox', { name: /编辑/ }).fill('照着回复：第二版。');
  await page.getByRole('dialog').getByRole('button', { name: '重新生成' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '继续' }).click();
  await expect(lastReply(page)).toContainText('第二版。');
  await replied(page);
  await expect(lastReply(page)).toContainText('2/2');
  await expect(page.getByRole('button', { name: '下一版' })).toBeDisabled();
  await expectMobileLayout(page);
  await preview.screenshot('高级对话-切换版本');

  await page.getByRole('button', { name: '上一版' }).click();
  await expect(lastReply(page)).toContainText('第一版。');
  await expect(lastReply(page)).toContainText('1/2');
  await page.reload();
  await expect(lastReply(page)).toContainText('第一版。');
  await page.getByRole('button', { name: '下一版' }).click();
  await expect(lastReply(page)).toContainText('第二版。');

  // 这次没写出来，之前写好的也能找回来
  await page.locator('.bd-user-msg').getByRole('button', { name: '编辑' }).click();
  await page.getByRole('textbox', { name: /编辑/ }).fill('这一轮写不出来');
  await page.getByRole('dialog').getByRole('button', { name: '重新生成' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '继续' }).click();
  await expect(lastReply(page)).toContainText('这一轮没写出来');
  await expect(lastReply(page)).toContainText('3/3');
  await page.getByRole('button', { name: '上一版' }).click();
  await expect(lastReply(page)).toContainText('第二版。');
});

test('@advanced @advanced-chat @layout 搜索这段对话：逐处跳转，收起的面板会打开', async ({
  page,
  preview,
}) => {
  await openCard(page, {});
  await say(
    page,
    '照着回复：码头的**灯**塔亮了。\n\n<div style="height:900px">海</div>\n\n没有别的。'
  );
  await replied(page);
  await say(
    page,
    '照着回复：雾散了。\n\n<details><summary>航海日志</summary>灯塔第三夜</details>\n\n<div style="height:900px">海</div>'
  );
  await replied(page);
  await page.getByRole('button', { name: '搜索', exact: true }).click();
  const search = page.getByRole('search');
  await search.getByRole('textbox').fill('灯塔第三夜');
  // 玩家那句原样写着同样的字，所以是两处；先看最近的
  await expect(search).toContainText('2/2');
  await expect(lastReply(page).getByText('灯塔第三夜')).toBeInViewport();
  await expectMobileLayout(page);
  await preview.screenshot('高级对话-搜索');
  // 加粗拆成几段的词也找得到
  await search.getByRole('textbox').fill('码头的灯塔亮了');
  await expect(search).toContainText('2/2');
  await expect(page.locator('.bd-ai-msg').first().locator('strong')).toBeInViewport();
  await search.getByRole('button', { name: '上一处' }).click();
  await expect(search).toContainText('1/2');
  await expect(page.locator('.bd-user-msg').first()).toBeInViewport();
  await expect(search.getByRole('button', { name: '上一处' })).toBeDisabled();
  await search.getByRole('textbox').fill('没写过');
  await expect(search).toContainText('没找到');
  await search.getByRole('button', { name: '关闭搜索' }).click();
  await expect(search).toHaveCount(0);
});

test('@advanced @advanced-chat @phone 打字时收起工具行，给正文多留两行', async ({ page }) => {
  await openCard(page, {});
  await say(page, '照着回复：好。');
  await replied(page);
  const settings = page.getByRole('button', { name: '设置', exact: true });
  await expect(settings).toBeVisible();
  await input(page).focus();
  await expect(settings).toBeHidden();
  await input(page).blur();
  await expect(settings).toBeVisible();
  // 安卓最常见的 360 宽也要排在一行里
  await page.setViewportSize({ width: 360, height: 780 });
  const top = async (name: string) =>
    (await page.getByRole('button', { name, exact: true }).boundingBox())!.y;
  await expect.poll(async () => (await top('回到底部')) - (await top('设置'))).toBe(0);
});

test('@web-auth 游客也能玩大世界卡：选开场白、发一句、收到回复', async ({ page, preview }) => {
  await preview.scenario('web-auth');
  await openCard(page, { openings: [{ user: '照着回复：灯塔亮了。', ai: '' }] });
  await page.getByRole('button', { name: '登录 / 注册' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '先以游客身份聊聊' }).click();
  await page.getByRole('button', { name: '照着回复：灯塔亮了。' }).click();
  await replied(page);
  await expect(lastReply(page)).toContainText('灯塔亮了。');
  await say(page, '照着回复：门开了一条缝。');
  await replied(page);
  await expect(lastReply(page)).toContainText('门开了一条缝。');
  await expectMobileLayout(page);
  await preview.screenshot('高级对话-游客');
  // 刷新后还是这段对话
  await page.reload();
  await expect(lastReply(page)).toContainText('门开了一条缝。');
});

test('@web-auth 游客也能玩大世界卡：选开场白、发一句、收到回复', async ({ page, preview }) => {
  await preview.scenario('web-auth');
  await openCard(page, { openings: [{ user: '照着回复：灯塔亮了。', ai: '' }] });
  await page.getByRole('button', { name: '登录 / 注册' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '先以游客身份聊聊' }).click();
  await page.getByRole('button', { name: '照着回复：灯塔亮了。' }).click();
  await replied(page);
  await expect(lastReply(page)).toContainText('灯塔亮了。');
  await say(page, '照着回复：门开了一条缝。');
  await replied(page);
  await expect(lastReply(page)).toContainText('门开了一条缝。');
  await expectMobileLayout(page);
  await preview.screenshot('高级对话-游客');
  // 刷新后还是这段对话
  await page.reload();
  await expect(lastReply(page)).toContainText('门开了一条缝。');
});
