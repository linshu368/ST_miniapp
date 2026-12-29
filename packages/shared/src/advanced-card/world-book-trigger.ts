import type { AdvancedWorldBookEntry } from '../api/advanced-cards';
import type { AdvancedRegexTest } from './regex-runner';
import { translateRulePattern } from './rule-pattern';

/** 一个触发词：普通文字（已转小写）、正则，或怎么都不会命中的写法。 */
type Keyword = { text: string } | TriggerRegex | 'never';
interface TriggerRegex {
  regex: AdvancedRegexTest;
  /** 命中时至少会出现其中一个（已转小写）；一个都没有就不用跑这条正则。写法复杂、说不准的是 null */
  words: string[] | null;
}

const SLASHED = /^\/(.+)\/([a-z]*)$/s;

/**
 * 春水实测（报告第 16 节）：
 *   `/…/`、条目勾了「正则」、或者不带斜杠但含有 | 的，按正则匹配；其余按普通文字找。
 *   都不分大小写。没勾「正则」时，连空内容都能匹配上的写法（如 `.*`）不算数，写错的也不算数。
 */
function keywordOf(source: string, useRegex: boolean): Keyword {
  const word = source.trim();
  if (!SLASHED.test(word) && !useRegex && !word.includes('|')) return { text: word.toLowerCase() };
  const regex = regexOf(word);
  if (!regex) return 'never';
  const words = requiredWords(SLASHED.exec(word)?.[1] ?? word);
  if (words || useRegex) return { regex, words };
  return new RegExp(regex.pattern, regex.flags).test('') ? 'never' : { regex, words };
}

/**
 * 作者最常写的是 `(?:词|词.{0,56}词)`：每个分支都有固定的词。先看这些词在不在，比编译、执行正则快得多——
 * 真卡里有上千条这样的条目，全跑一遍要一百多毫秒，先看词只要几毫秒。
 */
function requiredWords(source: string): string[] | null {
  const body = /^\((?:\?:)?([^()]*)\)$/s.exec(source)?.[1] ?? source;
  const words = body.split('|').map((branch) =>
    branch
      .split(/\.(?:\{\d+(?:,\d*)?\}|[*+?])?\??/)
      .reduce((longest, part) => (part.length > longest.length ? part : longest))
      .toLowerCase()
  );
  return words.every((word) => word) && !/[\\[\](){}*+?^$]/.test(words.join('')) ? words : null;
}

/** 去掉两头的斜杠、翻成 JS 写法；写错的返回 null。 */
function regexOf(word: string): AdvancedRegexTest | null {
  const slashed = SLASHED.exec(word);
  const { pattern, flags } = translateRulePattern(slashed ? slashed[1]! : word);
  const all = new Set(`${flags}i${(slashed?.[2] ?? '').replace(/[^ms]/g, '')}`);
  const regex = { pattern, flags: [...all].join('') };
  try {
    new RegExp(regex.pattern, regex.flags);
    return regex;
  } catch {
    return null;
  }
}

/** 有正则符号（不算 | 和点号）且写法正确；导入别家的卡时用来判断该不该按正则。 */
export const advancedWordIsRegex = (word: string): boolean =>
  /[\\[\](){}*+?^$]/.test(word) && regexOf(word.trim()) !== null;

/** 什么内容都能匹配上的写法，例如 `(?s).*`。只拿两小段文字试，不会卡住。 */
export function advancedWordMatchesAll(word: string): boolean {
  const regex = advancedWordIsRegex(word) ? regexOf(word.trim()) : null;
  return (
    regex !== null && ['', '字'].every((text) => new RegExp(regex.pattern, regex.flags).test(text))
  );
}

/**
 * 把一个触发词写进表达式。带括号或长得像 AND / OR / NOT 的会被拆开，要包起来：
 * 正则包成 `/…/`，普通文字加引号。
 */
export function advancedExpressionWord(word: string, useRegex = false): string {
  if (SLASHED.test(word) || !/[()"]|(?:^|\s)(?:AND|OR|NOT)(?:\s|$)/.test(word)) return word;
  if (useRegex || word.includes('|'))
    return `/${word.replace(/\\.|\//g, (part) => (part === '/' ? '\\/' : part))}/`;
  return word.includes('"') ? `/${word.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&')}/` : `"${word}"`;
}

type Hit = (keyword: Keyword) => boolean;
export interface AdvancedTrigger {
  /** 判断要用到的全部正则，先成批跑完再判断 */
  regexes: TriggerRegex[];
  matches: (input: { lower: string; regexHit: (regex: AdvancedRegexTest) => boolean }) => boolean;
}

const compiled = new WeakMap<AdvancedWorldBookEntry, AdvancedTrigger>();

/** 条目内容不变就只解析一次：大卡有上千条，每轮重新解析很慢。 */
export function advancedTrigger(entry: AdvancedWorldBookEntry): AdvancedTrigger {
  const known = compiled.get(entry);
  if (known) return known;
  const keywords: Keyword[] = [];
  const keyword = (source: string): Keyword => {
    const value = keywordOf(source, entry.useRegex);
    keywords.push(value);
    return value;
  };
  const test = entry.triggerExpression.trim()
    ? parseExpression(entry.triggerExpression, keyword)
    : parseKeys(entry, keyword);
  const trigger: AdvancedTrigger = {
    regexes: keywords.flatMap((item) => (item !== 'never' && 'regex' in item ? [item] : [])),
    matches: ({ lower, regexHit }) =>
      test((item) => {
        if (item === 'never') return false;
        return 'regex' in item ? regexHit(item.regex) : lower.includes(item.text);
      }),
  };
  compiled.set(entry, trigger);
  return trigger;
}

function parseKeys(
  entry: AdvancedWorldBookEntry,
  keyword: (source: string) => Keyword
): (hit: Hit) => boolean {
  const list = (words: string[]) => words.filter((word) => word.trim()).map(keyword);
  const keys = list(entry.keys);
  const secondary = list(entry.secondaryKeys);
  if (!keys.length) return () => false;
  return (hit) =>
    (entry.logic === 1 ? keys.every(hit) : keys.some(hit)) &&
    (!secondary.length || secondary.some(hit));
}

interface Token {
  kind: 'operator' | 'word' | 'regex' | 'quoted';
  text: string;
}
/** 依次是：括号、整段正则（里面可以有空格和括号）、引号里的原文、普通词 */
const TOKEN =
  /\s*(?:([()])|(\/(?:\\.|\[(?:\\.|[^\]\\])*\]|[^/\\[])+\/[a-z]*)(?=[\s()]|$)|"([^"]+)"(?=[\s()]|$)|([^\s()]+))/y;

export function advancedExpressionTokens(expression: string): Token[] {
  const tokens: Token[] = [];
  const source = expression.trimEnd();
  TOKEN.lastIndex = 0;
  for (let match = TOKEN.exec(source); match; match = TOKEN.exec(source)) {
    const [, bracket, regex, quoted, word] = match;
    if (bracket) tokens.push({ kind: 'operator', text: bracket });
    else if (regex) tokens.push({ kind: 'regex', text: regex });
    else if (quoted) tokens.push({ kind: 'quoted', text: quoted });
    else if (['AND', 'OR', 'NOT'].includes(word!)) tokens.push({ kind: 'operator', text: word! });
    else {
      const last = tokens.at(-1);
      // 关键词里允许有空格：相邻的普通词拼回一个
      if (last?.kind === 'word') last.text += ` ${word}`;
      else tokens.push({ kind: 'word', text: word! });
    }
  }
  return tokens;
}

/** 「灯塔 AND NOT (雨伞)」：NOT 最先算，其次 AND，最后 OR；写错的表达式按没触发处理。 */
function parseExpression(
  expression: string,
  keyword: (source: string) => Keyword
): (hit: Hit) => boolean {
  type Test = (hit: Hit) => boolean;
  const tokens = advancedExpressionTokens(expression);
  let index = 0;
  const take = (operator: string): boolean => {
    const token = tokens[index];
    if (token?.kind !== 'operator' || token.text !== operator) return false;
    index += 1;
    return true;
  };
  const parseOr = (): Test => {
    const parts = [parseAnd()];
    while (take('OR')) parts.push(parseAnd());
    return (hit) => parts.some((part) => part(hit));
  };
  const parseAnd = (): Test => {
    const parts = [parseNot()];
    while (take('AND')) parts.push(parseNot());
    return (hit) => parts.every((part) => part(hit));
  };
  const parseNot = (): Test => {
    if (take('NOT')) {
      const inner = parseNot();
      return (hit) => !inner(hit);
    }
    if (take('(')) {
      const inner = parseOr();
      if (!take(')')) throw new SyntaxError('missing )');
      return inner;
    }
    const token = tokens[index];
    if (!token || token.kind === 'operator') throw new SyntaxError('missing keyword');
    index += 1;
    const item =
      token.kind === 'quoted' ? { text: token.text.trim().toLowerCase() } : keyword(token.text);
    return (hit) => hit(item);
  };
  try {
    const test = parseOr();
    return index === tokens.length ? test : () => false;
  } catch {
    return () => false;
  }
}
