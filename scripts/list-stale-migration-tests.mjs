#!/usr/bin/env node
/**
 * 列出可以删掉的迁移验证脚本（只列不删）。
 *
 * 约定（packages/shared/migrations/README.md「写法」、migrations-and-rollbacks 规范）：迁移验证脚本只服务
 * 执行前验证、不进 CI。迁移在生产执行满 N 天（默认 7）、脚本 N 天内没改过、且没有其他保留文件依赖时删除。
 *
 * 生产执行时间以账本 supabase_migrations.repo_migrations 为准。脚本不连库：先导出账本，再把文件交给它
 * （每行"文件名 日期"，空白分隔）：
 *
 *   SELECT filename, applied_at::date FROM supabase_migrations.repo_migrations ORDER BY 1;
 *
 *   node scripts/list-stale-migration-tests.mjs --applied <账本导出文件> [--days 7] [--json]
 *
 * 账本不全：在 workflow 之外执行的迁移不在账本里，对应脚本会被列为"迁移未入账"保留，需人工确认。
 * 旧三位编号迁移早于账本（2026-09-10 前），视为已执行。
 */

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';

const DAY_MS = 86_400_000;
const MIGRATION_REF = /\b(\d{3}_[a-z0-9_]+\.sql|20\d{6}_[a-z0-9_]+\.sql)\b/g;
const CANDIDATE = [
  /^scripts\/test-[^/]+$/,
  /^scripts\/[^/]+\.sql$/,
  /^scripts\/sql\//,
  /^packages\/shared\/migrations\/(tests|fixtures)\//,
];
// 引用这些地方不算"依赖"：文档和历史任务只是记录，已执行的迁移不能改，legacy 规则的放行清单删文件时一并清理。
const NON_BLOCKING_REFERRER = [
  /\.md$/,
  /^docs\//,
  /^\.trellis\//,
  /^packages\/shared\/migrations\/[^/]+\.sql$/,
  /^scripts\/check-legacy-references\.mjs$/,
];

function parseArgs(argv) {
  const args = { days: 7, json: false, applied: null };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--applied') args.applied = argv[++i];
    else if (argv[i] === '--days') args.days = Number(argv[++i]);
    else if (argv[i] === '--json') args.json = true;
    else throw new Error(`unknown argument: ${argv[i]}`);
  }
  if (!args.applied) throw new Error('--applied <账本导出文件> is required');
  if (!Number.isInteger(args.days) || args.days < 1)
    throw new Error('--days must be a positive integer');
  return args;
}

function git(args) {
  return execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
}

function readApplied(path) {
  const applied = new Map();
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    const [name, date] = line.trim().split(/[\s,|]+/);
    if (name?.endsWith('.sql') && /^\d{4}-\d{2}-\d{2}$/.test(date ?? '')) applied.set(name, date);
  }
  if (applied.size === 0) throw new Error(`no "filename date" rows found in ${path}`);
  return applied;
}

function referrersOf(path) {
  let out = '';
  try {
    out = git(['grep', '-l', '-F', basename(path), '--', '.']);
  } catch {
    return []; // git grep 无命中时退出码为 1
  }
  return out.split('\n').filter((file) => file && file !== path);
}

function describe(path, ctx) {
  const body = readFileSync(path, 'utf8');
  const refs = [...new Set(body.match(MIGRATION_REF) ?? [])].filter((name) =>
    ctx.migrations.has(name)
  );
  const dated = refs.filter((name) => name.startsWith('20'));
  const missing = dated.filter((name) => !ctx.applied.has(name));
  const tooNew = dated.filter(
    (name) => ctx.applied.has(name) && ctx.applied.get(name) > ctx.cutoff
  );
  const lastEdit = git(['log', '-1', '--format=%cs', '--', path]).trim();
  const referrers = referrersOf(path);
  return {
    path,
    lines: body.split('\n').length - 1,
    root: dated.length > 0,
    missing,
    tooNew,
    recentEdit: lastEdit > ctx.cutoff ? lastEdit : null,
    packageScripts:
      referrers.includes('package.json') || referrers.some((f) => f.endsWith('/package.json')),
    blocking: referrers.filter(
      (f) => !f.endsWith('package.json') && !NON_BLOCKING_REFERRER.some((re) => re.test(f))
    ),
  };
}

/** 先取满足条件的根脚本，再反复：被保留文件依赖的移出；只被待删文件引用的辅助文件并入。 */
function closure(items) {
  const byPath = new Map(items.map((item) => [item.path, item]));
  const fresh = (item) => item.missing.length === 0 && item.tooNew.length === 0 && !item.recentEdit;
  const remove = new Set(items.filter((item) => item.root && fresh(item)).map((item) => item.path));
  const heldBy = new Map();
  for (let changed = true; changed; ) {
    changed = false;
    for (const item of items) {
      const outside = item.blocking.filter((f) => !remove.has(f));
      if (remove.has(item.path) && outside.length > 0) {
        remove.delete(item.path);
        heldBy.set(item.path, outside);
        changed = true;
      } else if (
        !remove.has(item.path) &&
        !item.root &&
        fresh(item) &&
        item.blocking.length > 0 &&
        outside.length === 0
      ) {
        remove.add(item.path);
        changed = true;
      }
    }
  }
  return { remove: [...remove].sort().map((p) => byPath.get(p)), heldBy };
}

function keepReason(item, heldBy) {
  if (item.missing.length) return `迁移未入账：${item.missing.join(', ')}`;
  if (item.tooNew.length) return `迁移执行未满期：${item.tooNew.join(', ')}`;
  if (item.recentEdit) return `近期改过：${item.recentEdit}`;
  if (heldBy.has(item.path)) return `仍被依赖：${heldBy.get(item.path).slice(0, 3).join(', ')}`;
  return item.root ? '其他' : '辅助文件，仍被保留的脚本使用或无人引用';
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const cutoff = new Date(Date.now() - args.days * DAY_MS).toISOString().slice(0, 10);
  const tracked = git(['ls-files']).split('\n').filter(Boolean);
  const ctx = {
    cutoff,
    applied: readApplied(args.applied),
    migrations: new Set(
      tracked
        .filter((f) => /^packages\/shared\/migrations\/[^/]+\.sql$/.test(f))
        .map((f) => basename(f))
    ),
  };
  const items = tracked
    .filter((f) => CANDIDATE.some((re) => re.test(f)))
    .map((f) => describe(f, ctx));
  const { remove, heldBy } = closure(items);
  const removeSet = new Set(remove.map((item) => item.path));
  const kept = items
    .filter((item) => !removeSet.has(item.path))
    .map((item) => ({ path: item.path, reason: keepReason(item, heldBy) }));

  if (args.json) {
    console.log(
      JSON.stringify(
        { cutoff, remove: remove.map(({ path, lines }) => ({ path, lines })), kept },
        null,
        2
      )
    );
    return;
  }
  const total = remove.reduce((sum, item) => sum + item.lines, 0);
  console.log(
    `截止 ${cutoff}（生产执行满 ${args.days} 天）：可删 ${remove.length} 个文件，共 ${total} 行`
  );
  for (const item of remove) console.log(`  ${item.path}  (${item.lines} 行)`);
  const withScripts = remove.filter((item) => item.packageScripts);
  if (withScripts.length)
    console.log(
      `删除时同步 package.json 里引用它们的命令：${withScripts.map((i) => basename(i.path)).join(', ')}`
    );
  console.log(
    '删除时同步：scripts/check-legacy-references.mjs 里指向这些文件的放行；spec/docs 里的引用注明已删。'
  );
  console.log(`保留 ${kept.length} 个（--json 查看逐个原因）`);
}

try {
  main();
} catch (err) {
  console.error(`list-stale-migration-tests: ${err instanceof Error ? err.message : String(err)}`);
  console.error(
    '用法：node scripts/list-stale-migration-tests.mjs --applied <账本导出文件> [--days 7] [--json]'
  );
  process.exit(2);
}
