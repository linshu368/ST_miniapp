import { plainText } from './plain-text';

/** 一处命中：哪条消息里的第几处 */
export interface SearchHit {
  messageId: string;
  nth: number;
}

/** 加粗、斜体的记号画出来就没了，数的时候也去掉 */
const searchable = (source: string) =>
  plainText(source)
    .replace(/[*`~]+|__+/g, '')
    .toLowerCase();

export function findHits(
  messages: readonly { id: string; content: string }[],
  query: string
): SearchHit[] {
  const word = query.trim().toLowerCase();
  if (!word) return [];
  return messages.flatMap(({ id, content }) => {
    // 只用来数有几处，真正定位在画出来的内容里找
    const count = searchable(content).split(word).length - 1;
    return Array.from({ length: count }, (_, nth) => ({ messageId: id, nth }));
  });
}

/** 在画出来的内容里找第几处，一句话被加粗、换色拆成几段也认得 */
export function rangeOf(root: Element, query: string, nth: number): Range | null {
  const word = query.trim().toLowerCase();
  if (!word) return null;
  const walker = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes: { node: Text; from: number }[] = [];
  let text = '';
  while (walker.nextNode()) {
    const node = walker.currentNode as Text;
    if (node.parentElement?.closest('style')) continue;
    nodes.push({ node, from: text.length });
    text += node.data.toLowerCase();
  }
  const found: number[] = [];
  for (let at = text.indexOf(word); at >= 0; at = text.indexOf(word, at + word.length))
    found.push(at);
  // 画面规则可能删掉一部分字，数量对不上时停在最后一处
  const start = found[Math.min(nth, found.length - 1)];
  if (start === undefined) return null;
  const point = (offset: number) => {
    const { node, from } = nodes.filter((item) => item.from <= offset).at(-1)!;
    return [node, Math.min(offset - from, node.length)] as const;
  };
  const range = root.ownerDocument.createRange();
  range.setStart(...point(start));
  const [last, offset] = point(start + word.length - 1);
  range.setEnd(last, Math.min(offset + 1, last.length));
  return range;
}
