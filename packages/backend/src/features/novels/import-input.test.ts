import { describe, expect, it } from 'vitest';
import { parseCsv, readResults } from './import-input.js';

describe('parseCsv', () => {
  it('handles BOM, quoted commas, escaped quotes and newlines', () => {
    const rows = parseCsv(
      '﻿file,job_id,name\r\ntxt/a.txt,a,"书名,带逗号"\n"txt/b.txt",b,"引号""里""面\n换行"\n'
    );
    expect(rows).toEqual([
      { file: 'txt/a.txt', job_id: 'a', name: '书名,带逗号' },
      { file: 'txt/b.txt', job_id: 'b', name: '引号"里"面\n换行' },
    ]);
  });
});

describe('readResults', () => {
  const line = (o: Record<string, unknown>) => JSON.stringify(o);
  it('keeps only the requested version and the last ok record per job', () => {
    const text = [
      line({ job_id: 'a', ok: true, title: '旧', tags: ['古风'], prompt_version: 'v1' }),
      line({ job_id: 'a', ok: true, title: '新', tags: ['古风'], prompt_version: 'v2' }),
      line({ job_id: 'b', ok: true, title: 'B', tags: ['纯爱'], prompt_version: 'v2' }),
      line({ job_id: 'b', ok: false, errors: ['x'], prompt_version: 'v2' }),
      line({ job_id: 'c', ok: false, prompt_version: 'v2' }),
      line({ job_id: 'c', ok: true, title: 'C', tags: [], prompt_version: 'v2' }),
    ].join('\n');
    const results = readResults(text, 'v2');
    expect([...results.keys()].sort()).toEqual(['a', 'c']);
    expect(results.get('a')?.title).toBe('新');
  });

  it('aborts when any line is malformed (e.g. a tag was deleted by hand)', () => {
    const text = [
      line({ job_id: 'a', ok: true, title: 'A', tags: ['古风'], prompt_version: 'v2' }),
      '{"job_id": "b", "ok": true, "title": "B", "tags": ["古风",], "prompt_version": "v2"}',
    ].join('\n');
    expect(() => readResults(text, 'v2')).toThrow('results_malformed_lines:1');
  });
});
