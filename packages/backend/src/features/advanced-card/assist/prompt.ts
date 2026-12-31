import type { AdvancedCardContent, AssistAdvancedCardRequest } from '@miniapp/shared';
import { EDIT_FORMAT } from './edits.js';

const GUIDE = `你帮角色卡作者写「引导页」：玩家开始对话前看到的一页网页，装在手机里宽 320 到 430、高约 650 的窗口中。
要求：
- 单个 HTML，样式和脚本都写在里面，不引用任何外部文件、字体或图片；作者已经在用的图片链接保留。
- 让玩家填好或选好信息；点开始按钮时，用 navigator.clipboard.writeText 复制一段整理好的开始信息，按钮上提示已复制。
- 不用 alert，不用本地存储，不跳转别的网页。
- 宽度跟着窗口走，任何宽度都不能左右滑动。按钮和输入框至少 44 像素高，输入框字号不小于 16px，文字和底色对比清楚。
- 底色和字色都写死，不跟随系统的白天夜间。
- 剧情文字只用作者给的，不替作者编新设定。`;

const LOOK = `你帮角色卡作者写对话页的 CSS，页面在手机上宽 320 到 430。
对话页的部件（选择器）：
body 中间的内容区（底色写在这里，作品有背景图时垫在图下面）；.bd-topbar 顶栏；.bd-model-selector 顶栏里的模型按钮；.bd-content-area 消息区
.bd-ai-msg 角色消息气泡；.bd-user-msg 玩家消息气泡；.bd-msg-actions / .bd-user-actions 气泡下的操作按钮
.bd-chat-input-wrap 整块输入区，里面有好几行；.bd-chat-input-box 圆角输入框，改输入框的底色、边框、圆角都写在它身上；.bd-chat-input-box textarea 只写字色，不写边框和底色；.bd-send-btn 发送按钮；.bd-opening 开场白选项
button、textarea、类名这些一般写法只在内容区里生效；顶栏和输入区要写出部件名才改得到。
气泡里是 p、strong、em、blockquote、details 等普通标签，其中 details、code 自带会跟着昼夜变的底色。
先分清作者说的是哪一种：
一、只说到某一处（某种气泡、顶栏、输入框、按钮、面板、字号行距）：只写那一处的规则，别的部件都不写，尤其不写 body，不写 -- 开头的色值。
二、说的是整体（风格、色调、氛围、白天黑夜）：第一条规则的选择器写 body, .bd-topbar, .bd-chat-input-wrap，三处一起换，background 和 color 直接写颜色，再把这组色值全部写死，没写到的部件会自动用它们：--background 整页底色、--foreground 正文、--card 输入框和小按钮的底色、--card-foreground、--primary 强调色，也是发送按钮的底色、--primary-foreground 发送按钮上的图标、--secondary 次要按钮底色（上面的图标用 --primary）、--secondary-foreground、--muted、--muted-foreground 次要小字（在整页底色上也要看得清）、--border 边框。然后再写气泡等部件。
要求：
- 颜色一律写 #rrggbb 或 rgba()，-- 开头的色值也写 #rrggbb。
- 改气泡底色时，同时在 .bd-ai-msg / .bd-user-msg 自己身上写字色，气泡下的操作按钮也要看得清，气泡里的 details、code 也要写上底色和字色。
- 玩家可能在白天也可能在夜间看，两种都要看得清：自己写了底色的地方，字色也要自己写。
- 盖在页面上的装饰要写 pointer-events: none。
- 回复里的标签（details、状态面板这些）作者没提到时只配颜色，不改大小、对齐和排列。
- 正文字号不小于 15px，文字和底色对比清楚。
- 不引用外部文件、字体和图片，要纹理和图案就用渐变或写在 data: 里的 SVG 画；作者已经在用的图片链接保留。
- 不隐藏按钮；不要改部件的定位和显示隐藏；不能让页面左右滑动。`;

/** 从头写时才加：不说的话模型会给一张黑底灰框的普通表单 */
const GUIDE_SCENE = `这一页是玩家对作品的第一印象，要有画面，不要做成普通表单：
- 先从作者的话和简介里定一个场景和一种材质，用渐变、CSS 图案、内联 SVG、光影把整页背景铺满，别用纯黑纯灰。
- 标题做成主角：字号拉开，按气质选字体（宋体 "Songti SC","STSong",serif；楷体 "Kaiti SC","STKaiti",serif；黑体用系统默认），可以配一点装饰线或图形。
- 输入框、选项、按钮都跟着场景做样子。三五个选项做成能点的卡片或标签，选中的一眼能看出来，不用下拉框。
- 可以有一两处很轻的动效。文字压在画面上时垫一层底，保证看得清。`;

const ONLY = '只按作者这次说的做，不做没要求的改动。';

const EDIT = `已有内容时，不要重写整份，只输出要改的地方，每处一段，格式：
${EDIT_FORMAT.open}
（从现有内容里一字不差地抄一小段，必须在全文中只出现一次）
${EDIT_FORMAT.middle}
（改成什么）
${EDIT_FORMAT.close}
要加新内容，就抄下插入位置旁边的一小段，在「改成什么」里带上它和新内容。没有要改的部分不要动。除了这些段落，不要写任何解释。`;

const whole = (kind: string) => `输出完整的内容，放在 \`\`\`${kind} 代码块里，不写解释。`;

/** 回复里会出现哪些标签和样式名：只取名字，不带作者写的文字。 */
export function replyTags({ prompt, display }: AdvancedCardContent): string[] {
  const sources = [
    ...prompt.text_rules.filter((rule) => rule.enabled).map((rule) => rule.replacement),
    prompt.output_format,
    ...display.openings.map((opening) => opening.ai),
  ];
  const tags = new Set<string>();
  for (const source of sources) {
    for (const [, tag = '', attributes = ''] of source.matchAll(
      /<([a-z][a-z0-9-]{0,30})\b([^<>]*)>/gi
    )) {
      const names = /\bclass\s*=\s*["']([^"'$]{1,120})["']/i.exec(attributes)?.[1] ?? '';
      const classes = names
        .trim()
        .split(/\s+/)
        .filter((name) => /^[\w-]+$/.test(name));
      tags.add([tag.toLowerCase(), ...classes].join('.'));
      if (tags.size >= 80) return [...tags];
    }
  }
  return [...tags];
}

export function assistMessages(
  card: AdvancedCardContent,
  { target, ask, earlier, current, issues }: AssistAdvancedCardRequest
): { system: string; user: string } {
  const kind = target === 'guide' ? 'html' : 'css';
  const editing = current.trim() !== '';
  const tags = target === 'css' ? replyTags(card) : [];
  const parts = [
    target === 'guide' &&
      `作品名：${card.info.title || '未命名'}${card.info.summary ? `\n简介：${card.info.summary.slice(0, 2_000)}` : ''}`,
    tags.length > 0 && `这张卡的回复里会出现这些标签：\n${tags.join('\n')}`,
    editing ? `现有内容：\n\`\`\`${kind}\n${current}\n\`\`\`` : '现在还没有内容。',
    earlier.length > 0 &&
      `作者之前说过（已经改好了）：\n${earlier.map((line) => `- ${line}`).join('\n')}`,
    `作者这次说：${ask}`,
    issues.length > 0 &&
      `这句要求已经改过一遍，在手机上量出下面这些问题，只修这些问题，别的不动：\n${issues.map((line) => `- ${line}`).join('\n')}`,
  ];
  return {
    system: [
      target === 'guide' ? GUIDE : LOOK,
      target === 'guide' && !editing && GUIDE_SCENE,
      ONLY,
      editing ? EDIT : whole(kind),
    ]
      .filter(Boolean)
      .join('\n'),
    user: parts.filter(Boolean).join('\n\n'),
  };
}
