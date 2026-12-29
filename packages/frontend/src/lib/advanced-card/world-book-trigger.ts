import {
  advancedExpressionTokens,
  advancedExpressionWord,
  type AdvancedWorldBookEntry,
} from '@miniapp/shared';

/** 编辑页看到的触发条件。expression 不为 null 时是没法拆成这三项的表达式，只能直接改原文。 */
export interface WorldBookTrigger {
  keys: string[];
  all: boolean;
  exclude: string[];
  expression: string | null;
}

type Token = ReturnType<typeof advancedExpressionTokens>[number];
const isOperator = (token: Token | undefined, text: string) =>
  token?.kind === 'operator' && token.text === text;

/** 「a OR b」「(a AND b)」「a」拆成词；混用或多层括号的拆不了。 */
function splitWords(tokens: Token[]): { words: string[]; all: boolean } | null {
  const inner =
    isOperator(tokens[0], '(') && isOperator(tokens.at(-1), ')') ? tokens.slice(1, -1) : tokens;
  const all = isOperator(inner[1], 'AND');
  const valid =
    inner.length % 2 === 1 &&
    inner.every((token, index) =>
      index % 2 ? isOperator(token, all ? 'AND' : 'OR') : token.kind !== 'operator'
    );
  return valid
    ? { words: inner.filter((_, index) => index % 2 === 0).map(({ text }) => text), all }
    : null;
}

/** 春水编辑器存的写法：`(灯塔 OR 雨伞) AND NOT (甲 OR 乙)`，两半都可以没有，只有一个词时可以不带括号。 */
export function readTrigger(entry: AdvancedWorldBookEntry): WorldBookTrigger {
  const expression = entry.triggerExpression.trim();
  if (!expression)
    return { keys: entry.keys, all: entry.logic === 1, exclude: [], expression: null };
  const failed = { keys: [], all: false, exclude: [], expression };
  const none = { words: [], all: false };
  const tokens = advancedExpressionTokens(expression);
  const not = tokens.findIndex((token) => isOperator(token, 'NOT'));
  const positive = not < 0 ? tokens : tokens.slice(0, Math.max(0, not - 1));
  const negative = not < 0 ? [] : tokens.slice(not + 1);
  if (not > 0 && !isOperator(tokens[not - 1], 'AND')) return failed;
  if (not >= 0 && !(isOperator(negative[0], '(') && isOperator(negative.at(-1), ')')))
    return failed;
  const keys = positive.length || not < 0 ? splitWords(positive) : none;
  const exclude = negative.length ? splitWords(negative) : none;
  if (!keys || !exclude || exclude.all) return failed;
  return { keys: keys.words, all: keys.all, exclude: exclude.words, expression: null };
}

const join = (words: string[], all: boolean) => words.join(all ? ' AND ' : ' OR ');
const group = (words: string[], all: boolean) =>
  words.length > 1 ? `(${join(words, all)})` : join(words, all);

/**
 * 没有排除词就存成关键词；有排除词只能存成表达式（春水也是这样）。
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
  const next = { ...entry, keys, logic: all ? 1 : 2 };
  if (!exclude.length) return { ...next, triggerExpression: '' };
  const wrap = (words: string[]) =>
    words.map((word) => advancedExpressionWord(word, entry.useRegex));
  const secondary = keys.length ? clean(entry.secondaryKeys) : [];
  const parts = [
    keys.length ? group(wrap(keys), all) : '',
    secondary.length ? group(wrap(secondary), false) : '',
  ];
  return {
    ...next,
    triggerExpression: [...parts.filter(Boolean), `NOT (${join(wrap(exclude), false)})`].join(
      ' AND '
    ),
  };
}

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
