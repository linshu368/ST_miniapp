/** 按文本扫作者写的 CSS：前端限定范围、后端导入换部件名都用它，不走 CSSOM，免得丢掉作者的写法。 */

/** 从 index 处的引号、注释、url(...) 或转义整个跳过去，返回下一个位置；都不是就返回 index。 */
export function skipToken(css: string, index: number): number {
  const char = css[index];
  if (char === '\\') return Math.min(index + 2, css.length);
  if (char === '/' && css[index + 1] === '*') {
    const end = css.indexOf('*/', index + 2);
    return end < 0 ? css.length : end + 2;
  }
  if (char === '"' || char === "'") {
    for (let at = index + 1; at < css.length; at += 1) {
      if (css[at] === '\\') at += 1;
      else if (css[at] === char) return at + 1;
      // 没配对的引号到行尾为止，和浏览器一致
      else if (css[at] === '\n') return at;
    }
    return css.length;
  }
  if ((char === 'u' || char === 'U') && /^url\(\s*[^\s"']/i.test(css.slice(index, index + 24))) {
    const end = css.indexOf(')', index);
    return end < 0 ? css.length : end + 1;
  }
  return index;
}

/** 找到 stops 里的某个字符（不进括号、引号、注释）；没有返回 -1。 */
export function findOutside(css: string, from: number, stops: string): number {
  let depth = 0;
  for (let index = from; index < css.length; ) {
    const next = skipToken(css, index);
    if (next > index) {
      index = next;
      continue;
    }
    const char = css[index]!;
    if (depth === 0 && stops.includes(char)) return index;
    if (char === '(' || char === '[') depth += 1;
    else if (char === ')' || char === ']') depth = Math.max(0, depth - 1);
    index += 1;
  }
  return -1;
}

/** 与 open 处的 `{` 配对的 `}`；没写完就算到结尾。 */
export function closingBrace(css: string, open: number): number {
  let depth = 0;
  for (let index = open; index < css.length; ) {
    const next = skipToken(css, index);
    if (next > index) {
      index = next;
      continue;
    }
    if (css[index] === '{') depth += 1;
    else if (css[index] === '}') {
      depth -= 1;
      if (depth === 0) return index;
    }
    index += 1;
  }
  return css.length;
}

export function splitSelectors(list: string): string[] {
  const parts: string[] = [];
  let from = 0;
  for (let comma = findOutside(list, 0, ','); comma >= 0; comma = findOutside(list, from, ',')) {
    parts.push(list.slice(from, comma));
    from = comma + 1;
  }
  parts.push(list.slice(from));
  return parts.map((part) => part.trim()).filter(Boolean);
}
