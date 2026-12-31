import {
  cleanOption,
  looksLikeOptions,
  MAX_OPTION_CHARS,
  optionRun,
  readOptionLine,
} from './option-lines';

/** 作者给单个选项起的类名：chat-option、lc-opt、role-choice；装它们的外壳 options、choices 不算 */
const OPTION_CLASS = /(?:^|[-_])(?:choice|option|opt)$/i;
const OWN_ACTION =
  'a[href], summary, input, textarea, select, label, audio, video, iframe, [popovertarget]';

/**
 * 点中的是不是一个选项，是就给出要填进输入框的文字。
 * 只看画出来的样子，不改作者的内容；认不准就当没点，正文照常能选字、能点开面板。
 */
export function optionAt(event: { target: Element; x: number; y: number }, reply: Element) {
  const { target } = event;
  const action = target.closest(OWN_ACTION);
  if ((action && reply.contains(action)) || window.getSelection()?.isCollapsed === false)
    return null;
  return namedOption(target, reply) ?? numberedOption(event, reply);
}

/** 作者起了类名的，或者并排的几个按钮（脚本不生效，点了本来没反应） */
function namedOption(target: Element, reply: Element): string | null {
  for (let node = target; node !== reply; node = node.parentElement!) {
    const isPeer = peerTest(node);
    const peers = isPeer ? [...(node.parentElement?.children ?? [])].filter(isPeer) : [];
    if (peers.length < 2) continue;
    if (node.tagName === 'BUTTON' && !surrounded(peers[0]!, peers.at(-1)!, reply)) return null;
    const text = optionText(node);
    return text.length >= 2 && text.length <= MAX_OPTION_CHARS ? text : null;
  }
  return null;
}

function peerTest(node: Element): ((other: Element) => boolean) | null {
  const name = [...node.classList].find((item) => OPTION_CLASS.test(item));
  if (name) return (other) => other.classList.contains(name);
  return node.tagName === 'BUTTON' ? (other) => other.tagName === 'BUTTON' : null;
}

/** 编号常常单独放在一个小格子里，不带进输入框 */
function optionText(node: Element): string {
  const whole = visibleText(node).trim();
  const [first = ''] = whole.split('\n');
  const badge = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
  let head = '';
  while (!head && badge.nextNode()) head = badge.currentNode.textContent?.trim() ?? '';
  const alone = /^(?:\d{1,2}|[A-H]|[①-⑩])[.、:：]?$/i.test(head) && whole.length > head.length;
  const rest = alone && first.startsWith(head) ? whole.slice(head.length) : whole;
  return readOptionLine(rest)?.text ?? cleanOption(rest);
}

/** 连着编号的几行：列表、各占一段，或者同一段里换行 */
function numberedOption(
  { target, x, y }: { target: Element; x: number; y: number },
  reply: Element
): string | null {
  const item = target.closest('ol > li');
  if (item && reply.contains(item)) {
    const items = [...item.parentElement!.children];
    const text = cleanOption(visibleText(item));
    const short = items.every((one) => visibleText(one).trim().length <= MAX_OPTION_CHARS);
    if (items.length < 2 || !short || !text) return null;
    return surrounded(items[0]!, items.at(-1)!, reply) ? text : null;
  }
  for (let node = target; node !== reply; node = node.parentElement!) {
    const found = lineOption(node, x, y, reply) ?? blockOption(node, reply);
    if (found) return found;
  }
  return lineOption(reply, x, y, reply);
}

/** 几行各是一个元素 */
function blockOption(node: Element, reply: Element): string | null {
  const blocks = [...(node.parentElement?.children ?? [])].filter(
    ({ tagName }) => tagName !== 'BR'
  );
  if (blocks.length < 2) return null;
  const run = optionRun(blocks.map(visibleText), blocks.indexOf(node));
  return run && surrounded(blocks[run.first]!, blocks[run.last]!, reply) ? run.text : null;
}

/** 几行写在同一段里，用 <br> 隔开：按手指落在哪一行算 */
function lineOption(block: Element, x: number, y: number, reply: Element): string | null {
  const nodes = [...block.childNodes];
  if (!nodes.some(({ nodeName }) => nodeName === 'BR')) return null;
  const lines: Range[] = [];
  let start = 0;
  for (let end = 0; end <= nodes.length; end += 1) {
    if (end < nodes.length && nodes[end]!.nodeName !== 'BR') continue;
    const line = document.createRange();
    line.setStart(block, start);
    line.setEnd(block, end);
    lines.push(line);
    start = end + 1;
  }
  const index = lines.findIndex((line) =>
    [...line.getClientRects()].some(
      (box) => x >= box.left && x <= box.right && y >= box.top && y <= box.bottom
    )
  );
  if (index < 0) return null;
  const run = optionRun(lines.map(String), index);
  return run && surrounded(lines[run.first]!, lines[run.last]!, reply) ? run.text : null;
}

const visibleText = (node: Element): string =>
  node instanceof HTMLElement ? node.innerText : (node.textContent ?? '');

/** 这组选项前后的文字像不像在让玩家选 */
function surrounded(first: Element | Range, last: Element | Range, reply: Element): boolean {
  const before = document.createRange();
  before.selectNodeContents(reply);
  if (first instanceof Range) before.setEnd(first.startContainer, first.startOffset);
  else before.setEndBefore(first);
  const after = document.createRange();
  after.selectNodeContents(reply);
  if (last instanceof Range) after.setStart(last.endContainer, last.endOffset);
  else after.setStartAfter(last);
  return looksLikeOptions(before.toString(), after.toString());
}
