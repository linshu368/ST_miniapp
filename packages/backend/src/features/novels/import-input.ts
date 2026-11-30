/**
 * 离线导入的输入解析（纯函数，可测）。
 * - 标签含 BLOCKED_TAGS 的小说一律不导入（涉及未成年人性内容）。
 * - 打标结果文件有任何一行不是合法 JSON 就整体中止：文件被外部改坏时不猜测、不修补。
 */
export const BLOCKED_TAGS: ReadonlySet<string> = new Set(['涉未成年', '萝莉']);

/** 打标结果文件被改坏：整体中止，不猜测修补 */
export class ResultsMalformedError extends Error {
  constructor(readonly malformedLines: number) {
    super(`results_malformed_lines:${malformedLines}`);
  }
}

export interface TagResult {
  title: string;
  tags: string[];
}

/** RFC 4180 CSV（书名里可能有逗号、引号、换行） */
export function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  const src = text.replace(/^﻿/, '');
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') {
      row.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else field += c;
  }
  if (field || row.length) rows.push([...row, field]);
  const [header = [], ...body] = rows.filter((r) => r.some((cell) => cell !== ''));
  return body.map((cells) => Object.fromEntries(header.map((h, i) => [h, cells[i] ?? ''])));
}

/** 严格读取：任何坏行都中止；同 job_id 取最后一条 */
export function readResults(text: string, version: string): Map<string, TagResult> {
  const lines = text.split('\n').filter((line) => line.trim());
  const latest = new Map<string, TagResult>();
  let malformed = 0;
  for (const line of lines) {
    let record: unknown;
    try {
      record = JSON.parse(line);
    } catch {
      malformed += 1;
      continue;
    }
    if (!record || typeof record !== 'object') continue;
    const r = record as Record<string, unknown>;
    if (r.prompt_version !== version || typeof r.job_id !== 'string') continue;
    if (r.ok === true && typeof r.title === 'string' && Array.isArray(r.tags)) {
      latest.set(r.job_id, {
        title: r.title,
        tags: r.tags.filter((t): t is string => typeof t === 'string'),
      });
    } else latest.delete(r.job_id);
  }
  if (malformed > 0) throw new ResultsMalformedError(malformed);
  return latest;
}
