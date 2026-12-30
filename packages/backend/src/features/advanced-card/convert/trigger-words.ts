/**
 * 作者常把好几个触发词写在同一格里：`甲, 乙, 丙`、`甲、乙`、`[甲, 乙]`、`甲 / 乙`、`灯塔 码头 雾港`。
 * 整格当一个词就永远触发不了，而且看不出来，导入时要拆开；写成正则的那一格必须整个留着，拆开就断了。
 * 春水只按逗号拆；其余几种在春水也触发不了，但意思很清楚，一并拆开。
 */
const LIST_MARK = /[,，、;；\n]/;
/** 套在整格或单个词外面的方括号、引号，只是列表的写法 */
const WRAPPER = /^["'“”‘’「『[【\s]+|["'“”‘’」』\]】\s]+$/g;

/**
 * 名字里也会有加号和括号（`C+级`、`老王(店主)`），不能凭有符号就当正则；
 * 只认正则才会有的组合：竖线、反斜杠、`(?`、`.*`、`.{0,5}`、`[火塔]台`、`(…)+`、首尾的 ^ 和 $。
 */
const PATTERN =
  /\||\\|\(\?|\[\^|\.(?:[*+?]|\{\d)|[\])](?:[*+?]|\{\d)|^\^|\$$|[^\s,，、[]\[[^\s,，、\]]+\]|\[[^\s,，、\]]+\][^\s,，、\]]/;
export const isTriggerPattern = (word: string): boolean =>
  /^\/.+\/[a-z]*$/s.test(word.trim()) || PATTERN.test(word);

export function splitTriggerWords(cells: string[]): string[] {
  return [...new Set(cells.flatMap((cell) => (isTriggerPattern(cell) ? [cell] : splitCell(cell))))];
}

function splitCell(cell: string): string[] {
  return cell
    .split(LIST_MARK)
    .flatMap((part) => part.split(/\s+[/／]\s+/))
    .flatMap(bySpaces)
    .map((part) => part.replace(WRAPPER, ''))
    .filter(Boolean);
}

/** 空格隔开的几个中文词是列表；外文词组（`New York`）和中间空一格的名字（`李 明`）是一个词，不拆。 */
function bySpaces(part: string): string[] {
  const words = part.trim().split(/\s+/);
  const chinese = words.filter((word) => /\p{Script=Han}/u.test(word));
  if (chinese.length < 2) return [part];
  return words.length > 2 || chinese.every((word) => word.length > 1) ? words : [part];
}
