/**
 * 从回复的文字里认出「选项」。各家作者没有统一的写法，多数只是连着的几行编号短句，
 * 所以看两件事：是不是从头编起、连着的几行；附近有没有「选项」「行动」这类字样，或者它就在整条回复的最后。
 */
export const MAX_OPTION_CHARS = 200;

const CIRCLED = '①②③④⑤⑥⑦⑧⑨⑩';
const CHINESE = '一二三四五六七八九十';
/** 单个字母、数字和汉字很容易是正文，后面得有标点、括号或者前面写了「选项」才算编号 */
const MARKERS = [
  /^(\d{1,2})\uFE0F?\u20E3\s*/u,
  new RegExp(`^([${CIRCLED}])\\s*[.、:：]?\\s*`, 'u'),
  new RegExp(`^(?:选项|选择|行动)\\s*(\\d{1,2}|[A-Ha-h]|[${CHINESE}])\\s*[.、:：)）]?\\s*`, 'u'),
  new RegExp(`^[[(（【]\\s*(\\d{1,2}|[A-Ha-h]|[${CHINESE}])\\s*[\\])）】]\\s*[.、:：]?\\s*`, 'u'),
  new RegExp(`^(\\d{1,2}|[A-Ha-h]|[${CHINESE}])\\s*(?:[、:：)）．]|\\.(?!\\d))\\s*`, 'u'),
];
/** 编号前后常见的小图标和列表符号 */
const DECORATION = /^(?:[\p{Extended_Pictographic}\uFE0F\u200D▶►▸•·➤\s]|[-*]\s)+/u;

const undecorated = (text: string) => {
  // 1️⃣ 这类也以数字开头，不会被当成图标去掉
  const rest = text.replace(DECORATION, '');
  return rest || text;
};

/** 这一行的编号（从 1 开始）和去掉编号后的文字；没有编号是 null */
export function readOptionLine(line: string): { order: number; text: string } | null {
  const source = undecorated(line.trim());
  for (const marker of MARKERS) {
    const match = marker.exec(source);
    if (!match) continue;
    const text = cleanOption(source.slice(match[0].length));
    return text ? { order: orderOf(match[1]!), text } : null;
  }
  return null;
}

function orderOf(mark: string): number {
  if (/^\d+$/.test(mark)) return Number(mark);
  const circled = CIRCLED.indexOf(mark);
  if (circled >= 0) return circled + 1;
  const chinese = CHINESE.indexOf(mark);
  return chinese >= 0 ? chinese + 1 : mark.toUpperCase().charCodeAt(0) - 64;
}

/** 填进输入框的样子：去掉小图标，整句被括号包着的去掉括号，换行并成一行 */
export function cleanOption(text: string): string {
  const flat = undecorated(text.replace(/\s+/g, ' ').trim()).trim();
  const wrapped = /^(?:\[([^[\]]+)\]|【([^【】]+)】|「([^「」]+)」)$/.exec(flat);
  return (wrapped?.[1] ?? wrapped?.[2] ?? wrapped?.[3] ?? flat).trim();
}

/** 点中的那一行属于哪一组：从 1 编起、一个不缺、至少两条。空行不算断开。返回这组的首尾位置。 */
export function optionRun(
  lines: string[],
  index: number
): { first: number; last: number; text: string } | null {
  const picked = readOptionLine(lines[index] ?? '');
  if (!picked || picked.text.length > MAX_OPTION_CHARS) return null;
  const reach = (step: 1 | -1) => {
    let edge = index;
    let order = picked.order;
    for (let at = index + step; at >= 0 && at < lines.length; at += step) {
      if (!lines[at]!.trim()) continue;
      const next = readOptionLine(lines[at]!);
      if (next?.order !== order + step || next.text.length > MAX_OPTION_CHARS) break;
      edge = at;
      order = next.order;
    }
    return { edge, order };
  };
  const top = reach(-1);
  const bottom = reach(1);
  return top.order === 1 && bottom.order >= 2
    ? { first: top.edge, last: bottom.edge, text: picked.text }
    : null;
}

const CUE = /选项|选择|抉择|行动|下一步|接下来|怎么做|怎么办/;
const CUE_CHARS = 80;
/** before 是这组选项前面的全部文字，after 是后面的 */
export const looksLikeOptions = (before: string, after: string): boolean =>
  CUE.test(before.replace(/\s+/g, '').slice(-CUE_CHARS)) || !after.trim();
