import { describe, expect, it } from 'vitest';
import { parseJobList, readRawFile } from './import-file.js';

const ok = { source_key: 'a1', title: '书名', tags: ['纯爱', '现代'], stars: 999, text: '正文。' };
const line = (value: unknown) => JSON.stringify(value);

describe('readRawFile', () => {
  it('accepts valid lines and skips blank ones', () => {
    const { novels, errors } = readRawFile(`${line(ok)}\n\n${line({ ...ok, source_key: 'a2' })}\n`);
    expect(errors).toEqual([]);
    expect(novels.map((n) => n.source_key)).toEqual(['a1', 'a2']);
  });

  it('reports line numbers and field reasons without content', () => {
    const text = [
      line(ok),
      '{not json',
      line({ ...ok, source_key: 'b', tags: ['不在库里'] }),
      line({ ...ok, source_key: 'c', title: '' }),
      line({ ...ok, source_key: 'd', extra: 1 }),
      line(ok),
    ].join('\n');
    const { errors } = readRawFile(text);
    expect(errors.map((e) => e.line)).toEqual([2, 3, 4, 5, 6]);
    expect(errors[1]!.reason).toContain('tags');
    expect(errors[4]!.reason).toContain('重复');
  });

  it('lets blocked tags through validation so the pipeline can skip them', () => {
    expect(readRawFile(line({ ...ok, tags: ['涉未成年'] })).errors).toEqual([]);
  });
});

describe('parseJobList', () => {
  it('ignores blank lines and # comments', () => {
    expect([...parseJobList('# 说明\n12\n\n  34  \n#56\n')]).toEqual(['12', '34']);
  });
});
