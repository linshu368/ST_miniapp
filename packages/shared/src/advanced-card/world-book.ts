import type { AdvancedWorldBookEntry } from '../api/advanced-cards';
import type { AdvancedRegexRunner } from './regex-runner';

/** 扫描深度 0 是「不限」，春水实测能扫到记忆轮数以外的旧消息；这里封顶 200 条。 */
export const ADVANCED_SCAN_ALL_MESSAGES = 200;

const AREA = { chat: 1, system: 2, user: 3, assistant: 4 } as const;
export const ADVANCED_INSERT_POSITION = { system: 1, before: 2, after: 3 } as const;

export interface AdvancedScanMessage {
  role: 'user' | 'assistant';
  content: string;
}
export interface AdvancedScanInput {
  /** 按时间先后，最后一条是本轮玩家输入 */
  messages: AdvancedScanMessage[];
  systemText: string;
  beforeText: string;
  regex: AdvancedRegexRunner;
  random: () => number;
}

/** 本轮命中的条目，按优先级数字从小到大；数字相同按卡里的先后。 */
export function matchAdvancedWorldBook(
  entries: AdvancedWorldBookEntry[],
  input: AdvancedScanInput
): AdvancedWorldBookEntry[] {
  const texts = new Map<string, ScanText>();
  return entries
    .filter((entry) => isTriggered(entry, input, texts))
    .sort((a, b) => a.insertionOrder - b.insertionOrder);
}

/** 要给世界书扫描备多少条旧消息；都不需要扫描时为 0。 */
export function advancedScanDepth(entries: AdvancedWorldBookEntry[]): number {
  let depth = 0;
  for (const entry of entries) {
    if (!entry.enabled || entry.constant || (!entry.keys.length && !entry.triggerExpression))
      continue;
    if (entry.scanDepth === 0) return ADVANCED_SCAN_ALL_MESSAGES;
    depth = Math.max(depth, entry.scanDepth);
  }
  return Math.min(depth, ADVANCED_SCAN_ALL_MESSAGES);
}

interface ScanText {
  raw: string;
  lower: string;
}

function isTriggered(
  entry: AdvancedWorldBookEntry,
  input: AdvancedScanInput,
  texts: Map<string, ScanText>
): boolean {
  if (!entry.enabled) return false;
  // 0 等于 100（春水如此）
  const probability = entry.probability || 100;
  if (probability < 100 && input.random() * 100 >= probability) return false;
  if (entry.constant) return true;
  const text = scanText(entry, input, texts);
  const hit = (keyword: string) => keywordHit(keyword, entry.useRegex, text, input.regex);
  // 有表达式就不看关键词
  if (entry.triggerExpression.trim()) return evaluateExpression(entry.triggerExpression, hit);
  const keys = entry.keys.filter((key) => key.trim());
  if (!keys.length || !(entry.logic === 1 ? keys.every(hit) : keys.some(hit))) return false;
  const secondary = entry.secondaryKeys.filter((key) => key.trim());
  return !secondary.length || secondary.some(hit);
}

function scanText(
  entry: AdvancedWorldBookEntry,
  { messages, systemText, beforeText }: AdvancedScanInput,
  cache: Map<string, ScanText>
): ScanText {
  const areas = new Set(entry.triggerAreas.length ? entry.triggerAreas : [AREA.chat]);
  const depth = entry.scanDepth;
  const key = `${depth}:${[...areas].sort().join()}`;
  const cached = cache.get(key);
  if (cached) return cached;
  const roles = new Set<AdvancedScanMessage['role']>();
  if (areas.has(AREA.chat) || areas.has(AREA.user)) roles.add('user');
  if (areas.has(AREA.chat) || areas.has(AREA.assistant)) roles.add('assistant');
  const parts = messages
    .slice(-(depth || ADVANCED_SCAN_ALL_MESSAGES))
    .filter(({ role }) => roles.has(role))
    .map(({ content }) => content);
  if (areas.has(AREA.system)) parts.push(systemText);
  // 前置词只有「不限深度」的条目扫得到（实测）
  if (!depth) parts.push(beforeText);
  const raw = parts.join('\n');
  const text = { raw, lower: raw.toLowerCase() };
  cache.set(key, text);
  return text;
}

function keywordHit(
  keyword: string,
  useRegex: boolean,
  text: ScanText,
  regex: AdvancedRegexRunner
): boolean {
  const word = keyword.trim();
  const end = word.lastIndexOf('/');
  if (useRegex && word.startsWith('/') && end > 0)
    return regex.test(word.slice(1, end), word.slice(end + 1).replace(/[gy]/g, ''), text.raw);
  return word !== '' && text.lower.includes(word.toLowerCase());
}

const OPERATORS = new Set(['AND', 'OR', 'NOT', '(', ')']);

/** 「灯塔 AND NOT (雨伞)」：NOT 最先算，其次 AND，最后 OR；写错的表达式按没触发处理。 */
function evaluateExpression(expression: string, hit: (keyword: string) => boolean): boolean {
  const tokens: string[] = [];
  for (const part of expression.replace(/[()]/g, ' $& ').split(/\s+/)) {
    if (!part) continue;
    const last = tokens.at(-1);
    // 关键词里允许有空格：相邻的普通词拼回一个
    if (!OPERATORS.has(part) && last !== undefined && !OPERATORS.has(last))
      tokens[tokens.length - 1] = `${last} ${part}`;
    else tokens.push(part);
  }
  let index = 0;
  const parseOr = (): boolean => {
    let value = parseAnd();
    while (tokens[index] === 'OR') {
      index += 1;
      const right = parseAnd();
      value = value || right;
    }
    return value;
  };
  const parseAnd = (): boolean => {
    let value = parseNot();
    while (tokens[index] === 'AND') {
      index += 1;
      const right = parseNot();
      value = value && right;
    }
    return value;
  };
  const parseNot = (): boolean => {
    const token = tokens[index];
    index += 1;
    if (token === 'NOT') return !parseNot();
    if (token === '(') {
      const value = parseOr();
      if (tokens[index] !== ')') throw new SyntaxError('missing )');
      index += 1;
      return value;
    }
    if (token === undefined || OPERATORS.has(token)) throw new SyntaxError('missing keyword');
    return hit(token);
  };
  try {
    const value = parseOr();
    return index === tokens.length && value;
  } catch {
    return false;
  }
}
