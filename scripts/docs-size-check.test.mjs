import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { LIMITS, findOversized } from './docs-size-check.mjs';

test('只报超过提醒线的文件，单独放宽的优先', () => {
  const root = mkdtempSync(join(tmpdir(), 'docs-size-'));
  try {
    mkdirSync(join(root, '.trellis/spec/a'), { recursive: true });
    writeFileSync(join(root, '.trellis/spec/a/big.md'), 'x'.repeat(3 * 1024));
    writeFileSync(join(root, '.trellis/spec/a/small.md'), 'x');
    const general = { path: '.trellis/spec', kb: 2 };
    assert.deepEqual(findOversized([general], root), [
      { file: '.trellis/spec/a/big.md', size: 3, kb: 2 },
    ]);
    const raised = { path: '.trellis/spec/a/big.md', kb: 4 };
    assert.deepEqual(findOversized([raised, general], root), []);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('每条提醒线都对得上真实文件，防止改名后悄悄失效', () => {
  for (const { path } of LIMITS) {
    assert.ok(findOversized([{ path, kb: 0 }]).length, path);
  }
});
