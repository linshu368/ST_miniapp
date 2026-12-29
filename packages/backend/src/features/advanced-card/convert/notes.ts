import type {
  AdvancedCardContent,
  AdvancedImportNote,
  AdvancedImportSource,
} from '@miniapp/shared';
import { hasContent, type Json } from './read.js';

export interface ConvertedCard {
  source: AdvancedImportSource;
  content: AdvancedCardContent;
  notes: AdvancedImportNote[];
}

/** 汇总「原文件里有、但没带进来生效」的条数；0 条的不返回。 */
export function importNotes(
  counts: Partial<Record<AdvancedImportNote['kind'], number>>
): AdvancedImportNote[] {
  return (Object.entries(counts) as Array<[AdvancedImportNote['kind'], number]>)
    .filter(([, count]) => count > 0)
    .map(([kind, count]) => ({ kind, count }));
}

/** 不认识又确实有内容的字段数。开关、编号这类标量没有作者内容，不计，免得吓到人。 */
export function unknownFieldCount(source: Json, known: ReadonlySet<string>): number {
  return Object.entries(source).filter(([key, value]) => !known.has(key) && hasContent(value))
    .length;
}
