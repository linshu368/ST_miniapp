#!/usr/bin/env node
/**
 * 开工前要读的文档容易只加不删。这里给它们设一条提醒线，超过就请人来看一眼。
 *
 *   node scripts/docs-size-check.mjs
 *
 * 只提醒，退出码恒为 0。超了不等于写错：内容确实都重要，就把下面的数字调大。
 * 要不要删由人决定，AI 不为了过线自行删减。
 */

import { readdirSync, statSync } from 'node:fs';
import { join, posix } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = join(fileURLToPath(import.meta.url), '..', '..');

/** 每份文件的提醒线（KB），按实际需要调。目录表示下面每份 .md。要给某一份单独放宽，就写在它的目录前面。 */
export const LIMITS = [
  { path: 'AGENTS.md', kb: 10 },
  { path: 'docs/ARCHITECTURE.md', kb: 15 },
  // 聊天和大世界卡、MOD 都写在这一份里（用户 2026-12-31 同意放宽）
  { path: 'docs/architecture/conversation.md', kb: 12 },
  { path: 'docs/architecture', kb: 8 },
  { path: '.trellis/spec', kb: 5 },
];

function markdownIn(path, root) {
  if (statSync(join(root, path)).isFile()) return [path];
  return readdirSync(join(root, path), { withFileTypes: true })
    .flatMap((entry) => {
      const child = posix.join(path, entry.name);
      if (entry.isDirectory()) return markdownIn(child, root);
      return entry.name.endsWith('.md') ? [child] : [];
    })
    .sort();
}

export function findOversized(limits = LIMITS, root = repoRoot) {
  const seen = new Set();
  const oversized = [];
  for (const { path, kb } of limits) {
    for (const file of markdownIn(path, root)) {
      if (seen.has(file)) continue;
      seen.add(file);
      const size = statSync(join(root, file)).size / 1024;
      if (size > kb) oversized.push({ file, size: Number(size.toFixed(1)), kb });
    }
  }
  return oversized;
}

function main() {
  const oversized = findOversized();
  for (const { file, size, kb } of oversized) {
    const message = `${size}KB，超过提醒线 ${kb}KB。请负责人看看：都重要就在 scripts/docs-size-check.mjs 调高；有重复或过时的再删。AI 不要自行删减。`;
    if (process.env.GITHUB_ACTIONS)
      console.log(`::warning file=${file},title=文档变长了::${message}`);
    else console.log(`⚠ ${file} ${message}`);
  }
  if (!oversized.length) console.log('开工前要读的文档都在提醒线以内。');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
