import type { AdvancedWorldBookEntry } from '@miniapp/shared';

/** 编辑页看到的触发条件。expression 不为 null 时是没法拆成这三项的表达式，只能直接改原文。 */
export interface WorldBookTrigger {
  keys: string[];
  all: boolean;
  exclude: string[];
  expression: string | null;
}

const OPERATOR = /(^|\s)(AND|OR|NOT)(\s|$)|[()]/;

/** 「a OR b」「a AND b」「a」拆成词；混用或带括号的拆不了。 */
function splitWords(text: string): { words: string[]; all: boolean } | null {
  const all = / AND /.test(text);
  const words = text.split(all ? / AND / : / OR /).map((word) => word.trim());
  return words.some((word) => !word || OPERATOR.test(word)) ? null : { words, all };
}

/** 春水编辑器存的写法：`(灯塔 OR 雨伞) AND NOT (甲 OR 乙)`，两半都可以没有，只有一个词时可以不带括号。 */
export function readTrigger(entry: AdvancedWorldBookEntry): WorldBookTrigger {
  const expression = entry.triggerExpression.trim();
  if (!expression)
    return { keys: entry.keys, all: entry.logic === 1, exclude: [], expression: null };
  const failed = { keys: [], all: false, exclude: [], expression };
  const [, positive = '', negative = ''] =
    /^(?:(.*?)(?:\s+AND\s+|$))??(?:NOT\s*\(([^()]*)\))?$/.exec(expression) ?? [];
  if (!positive && !negative) return failed;
  const inner = /^\(([^()]*)\)$/.exec(positive.trim())?.[1] ?? positive;
  const keys = inner ? splitWords(inner) : { words: [], all: false };
  const exclude = negative ? splitWords(negative) : { words: [], all: false };
  if (!keys || !exclude || exclude.all) return failed;
  return { keys: keys.words, all: keys.all, exclude: exclude.words, expression: null };
}

const join = (words: string[], all: boolean) => words.join(all ? ' AND ' : ' OR ');
const group = (words: string[], all: boolean) =>
  words.length > 1 ? `(${join(words, all)})` : join(words, all);

/**
 * 没有排除词就存成关键词，带括号、正则的词也不会出错；有排除词只能存成表达式（春水也是这样）。
 * 有表达式时副关键词不再起作用，所以要一并写进去。
 */
export function writeTrigger(
  entry: AdvancedWorldBookEntry,
  trigger: Pick<WorldBookTrigger, 'keys' | 'all' | 'exclude'>
): AdvancedWorldBookEntry {
  const { all } = trigger;
  const clean = (words: string[]) => words.map((word) => word.trim()).filter(Boolean);
  const keys = clean(trigger.keys);
  const exclude = clean(trigger.exclude);
  const next = {
    ...entry,
    keys,
    logic: all ? 1 : 2,
    useRegex: entry.useRegex || keys.some((key) => /^\/.+\/[a-z]*$/.test(key)),
  };
  if (!exclude.length) return { ...next, triggerExpression: '' };
  const secondary = keys.length ? clean(entry.secondaryKeys) : [];
  const parts = [
    keys.length ? group(keys, all) : '',
    secondary.length ? group(secondary, false) : '',
  ];
  return {
    ...next,
    triggerExpression: [...parts.filter(Boolean), `NOT (${join(exclude, false)})`].join(' AND '),
  };
}

/** 词里有括号或 AND / OR / NOT 时写不进表达式，排除词就不会生效。 */
export const excludeBroken = ({ keys, exclude }: WorldBookTrigger): boolean =>
  exclude.length > 0 && [...keys, ...exclude].some((word) => OPERATOR.test(word));

/** 列表里的一行摘要 */
export function triggerSummary(entry: AdvancedWorldBookEntry): string {
  if (entry.constant) return '常驻';
  const { keys, all, exclude, expression } = readTrigger(entry);
  if (expression) return expression;
  const parts = [
    keys.length ? `触发：${keys.join(all ? ' 与 ' : '，')}` : '',
    exclude.length ? `排除：${exclude.join('，')}` : '',
  ];
  return parts.filter(Boolean).join(' · ') || '未填触发词';
}

/** 春水新建条目的默认值 */
export const newWorldBookEntry = (name: string): AdvancedWorldBookEntry => ({
  name,
  content: '',
  enabled: true,
  constant: false,
  keys: [],
  secondaryKeys: [],
  logic: 2,
  useRegex: false,
  triggerExpression: '',
  triggerAreas: [3, 4],
  scanDepth: 2,
  probability: 100,
  insertionOrder: 10,
  insertionPositions: [1],
});
