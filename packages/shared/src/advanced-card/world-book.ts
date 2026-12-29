import type { AdvancedWorldBookEntry } from '../api/advanced-cards';
import type { AdvancedRegexRunner, AdvancedRegexTest } from './regex-runner';
import { advancedTrigger, type AdvancedTrigger } from './world-book-trigger';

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

interface ScanText {
  raw: string;
  lower: string;
}
interface Candidate {
  entry: AdvancedWorldBookEntry;
  /** 常驻条目不用扫描 */
  scan?: { trigger: AdvancedTrigger; text: ScanText };
}

/** 本轮命中的条目，按优先级数字从小到大；数字相同按卡里的先后。 */
export function matchAdvancedWorldBook(
  entries: AdvancedWorldBookEntry[],
  input: AdvancedScanInput
): AdvancedWorldBookEntry[] {
  const texts = new Map<string, ScanText>();
  const candidates = entries.flatMap((entry): Candidate[] => {
    if (!entry.enabled) return [];
    // 0 等于 100（春水如此）
    const probability = entry.probability || 100;
    if (probability < 100 && input.random() * 100 >= probability) return [];
    if (entry.constant) return [{ entry }];
    return [
      { entry, scan: { trigger: advancedTrigger(entry), text: scanText(entry, input, texts) } },
    ];
  });
  const regexHit = runRegexes(candidates, input.regex);
  return candidates
    .filter(
      ({ scan }) =>
        !scan ||
        scan.trigger.matches({
          lower: scan.text.lower,
          regexHit: (regex) => regexHit(regex, scan.text),
        })
    )
    .map(({ entry }) => entry)
    .sort((a, b) => a.insertionOrder - b.insertionOrder);
}

/** 同一段文字要试的正则合成一批跑：上千条分开跑光来回就超过每轮时限，合起来只要十来毫秒。 */
function runRegexes(
  candidates: Candidate[],
  runner: AdvancedRegexRunner
): (regex: AdvancedRegexTest, text: ScanText) => boolean {
  const batches = new Map<ScanText, AdvancedRegexTest[]>();
  for (const { scan } of candidates) {
    if (!scan?.trigger.regexes.length) continue;
    const { lower } = scan.text;
    const batch = batches.get(scan.text) ?? [];
    for (const { regex, words } of scan.trigger.regexes)
      if (!words || words.some((word) => lower.includes(word))) batch.push(regex);
    batches.set(scan.text, batch);
  }
  const hits = new Map<ScanText, Set<AdvancedRegexTest>>();
  for (const [text, tests] of batches) {
    const results = runner.testAll(tests, text.raw);
    hits.set(text, new Set(tests.filter((_, index) => results[index])));
  }
  return (regex, text) => hits.get(text)?.has(regex) ?? false;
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
  // 深度只数要扫的那类消息：只看玩家、深度 3 = 玩家最近 3 条（含本轮），不是最近 3 条里的玩家消息（实测）
  const parts = messages
    .filter(({ role }) => roles.has(role))
    .slice(-(depth || ADVANCED_SCAN_ALL_MESSAGES))
    .map(({ content }) => content);
  if (areas.has(AREA.system)) parts.push(systemText);
  // 前置词只有「不限深度」的条目扫得到（实测）
  if (!depth) parts.push(beforeText);
  const raw = parts.join('\n');
  const text = { raw, lower: raw.toLowerCase() };
  cache.set(key, text);
  return text;
}
