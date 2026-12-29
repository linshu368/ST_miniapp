import {
  ADVANCED_CARD_LIMITS,
  AdvancedWorldBookEntrySchema,
  type AdvancedWorldBookEntry,
  type AdvancedWorldBookGroup,
} from '@miniapp/shared';
import { newWorldBookEntry } from './world-book-trigger';

/** 春水「导出 JSON」的世界书文件。它只记一个插入位置和触发区域，多选的写进我们加的两个字段。 */
const POSITIONS = ['system_prompt', 'pre_prompt', 'post_prompt'] as const;
const AREAS: Record<string, number[]> = { all: [3, 4], system: [2], user: [3], assistant: [4] };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const text = (value: unknown) => (typeof value === 'string' ? value : '');
const texts = (value: unknown) =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
const whole = (value: unknown, fallback: number) =>
  typeof value === 'number' && Number.isFinite(value) ? Math.trunc(value) : fallback;

function areaName(areas: number[]): string {
  if (areas.includes(1) || (areas.includes(3) && areas.includes(4))) return 'all';
  return areas.includes(3) ? 'user' : areas.includes(4) ? 'assistant' : 'system';
}

export function exportWorldBook(
  title: string,
  entries: AdvancedWorldBookEntry[],
  groups: AdvancedWorldBookGroup[]
): string {
  const file = {
    format: 'worldbook',
    version: 1,
    exportedAt: new Date().toISOString(),
    title,
    categories: groups,
    entries: entries.map((entry, index) => ({
      id: String(index + 1),
      entryName: entry.name,
      keywords: entry.keys,
      secondaryKeywords: entry.secondaryKeys,
      triggerExpression: entry.triggerExpression,
      matchLogic: entry.logic === 1 ? 'and' : 'or',
      regexMatch: entry.useRegex,
      caseSensitive: false,
      matchWholeWords: false,
      triggerArea: areaName(entry.triggerAreas),
      triggerAreas: entry.triggerAreas,
      position: POSITIONS[(entry.insertionPositions[0] ?? 1) - 1],
      insertionPositions: entry.insertionPositions,
      scanDepth: entry.scanDepth,
      triggerProbability: entry.probability,
      priority: entry.insertionOrder,
      content: entry.content,
      enabled: entry.enabled,
      constant: entry.constant,
      ...(typeof entry.categoryId === 'string' ? { categoryId: entry.categoryId } : {}),
    })),
  };
  return JSON.stringify(file, null, 2);
}

function readEntry(value: Record<string, unknown>, index: number): AdvancedWorldBookEntry {
  const position = POSITIONS.findIndex((name) => name === value.position) + 1 || 1;
  const listed = (raw: unknown, max: number) =>
    Array.isArray(raw)
      ? raw.filter((item): item is number => Number.isInteger(item) && item >= 1 && item <= max)
      : [];
  const areas = listed(value.triggerAreas, 4);
  const positions = listed(value.insertionPositions, 3);
  const base = newWorldBookEntry(text(value.entryName) || `条目 ${index + 1}`);
  return AdvancedWorldBookEntrySchema.parse({
    ...base,
    content: text(value.content),
    enabled: value.enabled === true,
    constant: value.constant === true,
    keys: texts(value.keywords),
    secondaryKeys: texts(value.secondaryKeywords),
    triggerExpression: text(value.triggerExpression),
    logic: value.matchLogic === 'and' ? 1 : 2,
    useRegex: value.regexMatch === true,
    triggerAreas: areas.length ? areas : (AREAS[text(value.triggerArea)] ?? base.triggerAreas),
    insertionPositions: positions.length ? positions : [position],
    scanDepth: Math.min(10_000, Math.max(0, whole(value.scanDepth, base.scanDepth))),
    probability: Math.min(100, Math.max(0, whole(value.triggerProbability, 100))),
    insertionOrder: whole(value.priority, base.insertionOrder),
    ...(typeof value.categoryId === 'string' ? { categoryId: value.categoryId } : {}),
  });
}

/** 认不出就抛带说明的错误，不动现有条目。 */
export function parseWorldBook(raw: string): {
  entries: AdvancedWorldBookEntry[];
  groups: AdvancedWorldBookGroup[];
} {
  let file: unknown;
  try {
    file = JSON.parse(raw);
  } catch {
    throw new Error('文件内容不完整，请重新导出后再试');
  }
  if (!isRecord(file) || file.format !== 'worldbook' || !Array.isArray(file.entries))
    throw new Error('没认出这个文件，请选导出的世界书 JSON');
  if (file.entries.length > ADVANCED_CARD_LIMITS.worldBook) throw new Error('条目太多，请拆开导入');
  const groups = (Array.isArray(file.categories) ? file.categories : [])
    .filter(isRecord)
    .map((group) => ({ ...group, id: text(group.id), name: text(group.name) }))
    .filter((group) => group.id);
  return { entries: file.entries.filter(isRecord).map(readEntry), groups };
}
