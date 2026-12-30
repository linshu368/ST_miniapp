#!/usr/bin/env node
/**
 * docs/db/registry.yaml 的两种读法。登记表有上百张，改一处用不着整份读。
 *
 *   node scripts/db-registry.mjs show billing.wallet_ledger ops   # 看这几张表（或整个 schema）的完整登记
 *   node scripts/db-registry.mjs digest                           # 改了 registry.yaml 后重新生成精简版
 *
 * 精简版只用来找表，内容都从 registry.yaml 来，不手改。
 */

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = join(fileURLToPath(import.meta.url), '..', '..');
const registryPath = join(repoRoot, 'docs', 'db', 'registry.yaml');
const digestPath = join(repoRoot, 'docs', 'db', 'registry-digest.md');
const STATUS_LABEL = {
  frozen: '冻结，不加列',
  moving: '迁移中，不加列',
  planned: '还没建',
  external: '别处拥有，不改',
};
const PURPOSE_LIMIT = 70;
const PURPOSE_MIN = 12;
/** 只说来历或空行含义的开头，对找表没用。 */
const NOT_PURPOSE = /^(MIGRATION|原 |无行|由 .* 改名)/;

/** 按原文切出每张表的登记，保留换行和注释；不依赖 yaml 包，没装依赖的工作区也能查。 */
export function sliceTables(source) {
  const lines = source.split('\n');
  const start = lines.indexOf('tables:');
  const entries = new Map();
  let current = null;
  for (const line of lines.slice(start + 1)) {
    if (/^\S/.test(line)) break;
    const head = /^ {2}([a-z_]+\.[a-z0-9_]+):/.exec(line);
    if (head) entries.set((current = head[1]), []);
    if (current && !/^ {2}#/.test(line)) entries.get(current).push(line);
  }
  return new Map([...entries].map(([name, body]) => [name, body.join('\n').trimEnd()]));
}

/** 找出查询命中的表，以及登记里提到它们的其他表。 */
export function lookup(source, queries) {
  const tables = sliceTables(source);
  const names = [...tables.keys()];
  const hits = new Set();
  const missing = [];
  for (const query of queries) {
    const exact = names.filter((name) => name === query || name.startsWith(`${query}.`));
    const found = exact.length ? exact : names.filter((name) => name.includes(query));
    if (!found.length) missing.push(query);
    for (const name of found) hits.add(name);
  }
  const mentions = names.filter(
    (name) =>
      !hits.has(name) &&
      [...hits].some((hit) => new RegExp(`\\b${hit.split('.')[1]}\\b`).test(tables.get(name)))
  );
  return { entries: [...hits].map((name) => tables.get(name)), mentions, missing };
}

/** 用途取 note 开头的一两句，去掉括号里的迁移名和细节。 */
function purposeOf(note) {
  const clauses = String(note ?? '')
    .replace(/（[^（）]*）/g, '')
    .replace(/\s+/g, ' ')
    .split(/[。；]/)
    .map((clause) => clause.trim())
    .filter((clause) => clause && !NOT_PURPOSE.test(clause));
  let text = clauses.shift() ?? '';
  while (text.length < PURPOSE_MIN && clauses.length) text += `；${clauses.shift()}`;
  return text.length > PURPOSE_LIMIT ? `${text.slice(0, PURPOSE_LIMIT)}…` : text;
}

export function buildDigest(registry) {
  const out = [
    '# 数据库登记精简版',
    '',
    '由 `registry.yaml` 生成，只用来找表，不要手改。改了登记后跑 `node scripts/db-registry.mjs digest`。',
    '',
    '找到相关的表以后，用 `node scripts/db-registry.mjs show <表名或 schema> …` 看完整登记，里面有谁来写、能不能加列、jsonb 允许哪些键。拿不准就多看几张：同一个 schema 的、同一个函数一起写的、命令末尾列出的"还提到它"的。碰钱的把 `billing` 整个看一遍。',
    '',
    '性质：E 实体，S 状态，M 钱，J 任务，O 观测，C 配置，D 派生。没写用途的，看表名或查完整登记。',
  ];
  const retired = [];
  for (const [schema, info] of Object.entries(registry.schemas)) {
    const rows = [];
    for (const [name, entry] of Object.entries(registry.tables)) {
      if (name.split('.')[0] !== schema) continue;
      if (entry.status === 'drop') {
        retired.push(`\`${name}\``);
        continue;
      }
      const label = STATUS_LABEL[entry.status];
      const purpose = purposeOf(entry.note);
      rows.push(
        `- \`${name.split('.')[1]}\` ${entry.nature}${label ? `【${label}】` : ''}${purpose ? `：${purpose}` : ''}`
      );
    }
    if (rows.length)
      out.push('', `## ${schema}`, '', ...(info.purpose ? [info.purpose, ''] : []), ...rows);
  }
  if (retired.length)
    out.push('', '## 已删除或待删除，不要再用', '', ...retired.map((name) => `- ${name}`));
  return `${out.join('\n')}\n`;
}

export async function renderDigest() {
  const { parse } = await import('yaml');
  return buildDigest(parse(readFileSync(registryPath, 'utf8')));
}

export async function isDigestStale() {
  return !existsSync(digestPath) || readFileSync(digestPath, 'utf8') !== (await renderDigest());
}

async function main([command, ...args]) {
  if (command === 'digest') {
    writeFileSync(digestPath, await renderDigest());
    console.log('已更新 docs/db/registry-digest.md');
    return;
  }
  if (command === 'show' && args.length) {
    const { entries, mentions, missing } = lookup(readFileSync(registryPath, 'utf8'), args);
    if (entries.length) console.log(entries.join('\n\n'));
    if (mentions.length) console.log(`\n# 还提到它的表：${mentions.join('、')}`);
    if (missing.length) console.log(`\n# 没有登记：${missing.join('、')}`);
    return;
  }
  console.log('用法：node scripts/db-registry.mjs show <表名或 schema> … | digest');
  process.exitCode = 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main(process.argv.slice(2));
