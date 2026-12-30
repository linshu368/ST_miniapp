/**
 * 日历对话页的部件名换成我们的（和春水同名），作者的样式才落得到气泡、正文和输入区上。
 * 日历的官网打不开，这几个是从真卡的样式里推出来的，只收能确定指哪个部件的。
 * 真卡里还有大量酒馆的部件名（`.mes`、`#send_form` 等）：日历没有这些部件，原本就不生效，不对应，
 * 否则在我们这里反而会多出原平台没有的样子。
 */
const PARTS: [RegExp, string][] = [
  [/\.group\.is-assistant\s*>\s*div:first-child/g, '.bd-ai-msg'],
  [/\.group\.is-user\s*>\s*div:first-child/g, '.bd-user-msg'],
  [/\.rili-markdown-renderer(?![\w-])/g, '.markdown-body'],
  // 日历的输入区是一个 form，我们不是
  [/(?<![\w-])form(?::has\(\s*textarea\s*\))?\s+button\[type=["']?submit["']?\]/g, '.bd-send-btn'],
  // 日历的输入框就是 textarea 本身；我们外面还有一层圆角框，底色和边框要落在那层
  [/(?<![\w-])form:has\(\s*textarea\s*\)\s+textarea(?![\w:-])/g, '.bd-chat-input-box'],
  [/(?<![\w-])form:has\(\s*textarea\s*\)/g, '.bd-chat-input-wrap'],
];

export const riliCss = (css: string): string =>
  PARTS.reduce((text, [part, ours]) => text.replace(part, ours), css);
