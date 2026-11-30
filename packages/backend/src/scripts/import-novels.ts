/**
 * 离线导入小说（人工执行，不在产品请求路径上）。
 *
 * 输入：
 *   --source-dir   解压后的目录（含 catalog 里 file 列指向的 txt/…）
 *   --catalog      catalog.csv（job_id、name、displayed_star_count、file）
 *   --results      离线打标结果 results.jsonl（只取 --prompt-version 指定版本、ok=true 的最后一条）
 * 规则：
 *   - 书名、标签用打标结果；标签只留标签库内的词；简介取正文前 100 字（模型简介不入库）。
 *   - 标签含「涉未成年」或「萝莉」的整部跳过，不导入。
 *   - results.jsonl 有任何一行不是合法 JSON 就整体中止：结果文件被改坏时不猜测、不修补。
 *   - 每章 ≤ 1 万字，分章后自检（非空白字符一个不少）不过就跳过。
 * 写入：默认只演练（不连库写入）；--apply 需要 --target 与当前数据库一致，生产还要 --confirm-production。
 *   每部一次 app_core.import_novel（幂等），并发 --concurrency（默认 4），单次 30s，失败重试 2 次。
 * 输出：pino 日志 + --report 指定的 JSON 报告（只有计数与 job_id，不含书名正文）。
 *
 * 例：railway run -- pnpm --filter @miniapp/backend exec tsx src/scripts/import-novels.ts \
 *       --source-dir /tmp/novels --catalog …/catalog.csv --results …/results.jsonl \
 *       --prompt-version 1e0c2e30ea28 --report /tmp/novel-import-report.json [--apply --target test]
 */
import '../instrumentation.js';
import '../platform/config.js';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { NOVEL_TAGS } from '@miniapp/shared';
import { prisma } from '../lib/db.js';
import { createLogger } from '../lib/logger.js';
import {
  observeBackgroundRun,
  startStandaloneObservability,
} from '../lib/background-observability.js';
import { config } from '../platform/config.js';
import { withDeadline } from '../features/novels/catalog.js';
import {
  BLOCKED_TAGS,
  ResultsMalformedError,
  parseCsv,
  readResults,
  type TagResult,
} from '../features/novels/import-input.js';
import {
  chapterFingerprint,
  openingSummary,
  splitChapters,
  verifyChapters,
} from '../features/novels/chapters.js';

const log = createLogger('novels-import');
const CALL_MS = 30_000;
const RETRIES = 2;

interface Options {
  sourceDir: string;
  catalog: string;
  results: string;
  promptVersion: string;
  report: string;
  apply: boolean;
  target?: 'test' | 'production';
  confirmProduction: boolean;
  limit?: number;
  concurrency: number;
}

interface CatalogRow {
  job_id: string;
  name: string;
  file: string;
  displayed_star_count: string;
}

type Outcome = 'imported' | 'skipped' | 'failed';

function parseArgs(argv: string[]): Options {
  const value = (flag: string) => {
    const i = argv.indexOf(flag);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const required = (flag: string) => {
    const v = value(flag);
    if (!v) throw new Error(`missing ${flag}`);
    return v;
  };
  const target = value('--target');
  if (target !== undefined && target !== 'test' && target !== 'production')
    throw new Error('--target must be test or production');
  const limit = value('--limit');
  return {
    sourceDir: required('--source-dir'),
    catalog: required('--catalog'),
    results: required('--results'),
    promptVersion: required('--prompt-version'),
    report: required('--report'),
    apply: argv.includes('--apply'),
    target,
    confirmProduction: argv.includes('--confirm-production'),
    limit: limit ? Number(limit) : undefined,
    concurrency: Math.min(8, Math.max(1, Number(value('--concurrency') ?? 4))),
  };
}

function assertApplyAllowed(options: Options) {
  if (!options.apply) return;
  if (!options.target) throw new Error('apply_requires_explicit_target');
  if (options.target !== config.database.target)
    throw new Error(
      `apply_target_mismatch:requested=${options.target},configured=${config.database.target}`
    );
  if (options.target === 'production' && !options.confirmProduction)
    throw new Error('production_apply_requires_confirm_production');
}

function cleanTitle(title: string): string {
  return Array.from(title.trim()).slice(0, 60).join('');
}

interface Prepared {
  sourceKey: string;
  sourceTitle: string;
  title: string;
  summary: string;
  tags: string[];
  stars: number;
  sha: string;
  chapters: string[];
}

async function prepare(
  row: CatalogRow,
  result: TagResult | undefined,
  sourceDir: string
): Promise<Prepared | { skip: string }> {
  if (!result) return { skip: 'no_result' };
  if (result.tags.some((tag) => BLOCKED_TAGS.has(tag))) return { skip: 'blocked_tag' };
  const title = cleanTitle(result.title);
  if (!title) return { skip: 'empty_title' };
  const raw = await readFile(join(sourceDir, row.file), 'utf8');
  const chapters = splitChapters(raw);
  if (!verifyChapters(raw, chapters)) return { skip: 'split_failed' };
  const stars = Number(row.displayed_star_count);
  return {
    sourceKey: row.job_id,
    sourceTitle: row.name,
    title,
    summary: openingSummary(raw, [row.name, title]),
    tags: [...new Set(result.tags.filter((tag) => NOVEL_TAGS.has(tag)))].slice(0, 12),
    stars: Number.isFinite(stars) && stars >= 0 ? Math.floor(stars) : 0,
    sha: chapterFingerprint(chapters),
    chapters,
  };
}

async function write(p: Prepared): Promise<void> {
  // 有限重试：最多 RETRIES 次，幂等写入可安全重放
  for (let attempt = 0; attempt <= RETRIES; attempt++) {
    try {
      await withDeadline(
        prisma.$queryRaw`
          SELECT app_core.import_novel(${p.sourceKey}, ${p.sourceTitle}, ${p.title}, ${p.summary},
            ${p.tags}::text[], ${p.stars}::int, ${p.sha}, ${p.chapters}::text[])::text AS id`,
        CALL_MS,
        'novel import'
      );
      return;
    } catch (err) {
      const invalid = String((err as { message?: unknown })?.message ?? '').includes(
        'invalid novel import'
      );
      if (invalid || attempt >= RETRIES) throw err;
      log.warn(
        {
          event: 'novels.import',
          operation: 'novels.import.novel',
          source_key: p.sourceKey,
          attempt,
          err,
        },
        'retry'
      );
      await sleep(1000 * (attempt + 1));
    }
  }
  throw new Error('novel import retries exhausted');
}

async function processRow(
  row: CatalogRow,
  results: Map<string, TagResult>,
  options: Options
): Promise<{ outcome: Outcome; reason?: string; chapters?: number; chars?: number }> {
  const started = performance.now();
  const fields = {
    event: 'novels.import',
    operation: 'novels.import.novel',
    source_key: row.job_id,
  };
  try {
    const prepared = await prepare(row, results.get(row.job_id), options.sourceDir);
    if ('skip' in prepared) {
      log.info({ ...fields, outcome: 'skipped', skip_reason: prepared.skip }, 'novel skipped');
      return { outcome: 'skipped', reason: prepared.skip };
    }
    const chars = prepared.chapters.reduce((sum, c) => sum + c.length, 0);
    if (options.apply) await write(prepared);
    log.info(
      {
        ...fields,
        outcome: 'succeeded',
        chapter_count: prepared.chapters.length,
        char_count: chars,
        duration_ms: Math.round(performance.now() - started),
      },
      options.apply ? 'novel imported' : 'novel prepared (dry-run)'
    );
    return { outcome: 'imported', chapters: prepared.chapters.length, chars };
  } catch (err) {
    log.error({ ...fields, outcome: 'failed', err }, 'novel import failed');
    return { outcome: 'failed' };
  }
}

async function main(): Promise<'success' | 'partial'> {
  const options = parseArgs(process.argv.slice(2));
  assertApplyAllowed(options);
  const started = performance.now();
  const catalog = parseCsv(await readFile(options.catalog, 'utf8')) as unknown as CatalogRow[];
  const results = readResults(await readFile(options.results, 'utf8'), options.promptVersion);
  const rows = options.limit ? catalog.slice(0, options.limit) : catalog;
  const report = {
    mode: options.apply ? `apply:${options.target}` : 'dry-run',
    prompt_version: options.promptVersion,
    catalog_rows: catalog.length,
    selected: rows.length,
    imported: [] as string[],
    failed: [] as string[],
    skipped: {} as Record<string, string[]>,
    chapters: 0,
    chars: 0,
  };
  let next = 0;
  const worker = async () => {
    while (next < rows.length) {
      const row = rows[next++]!;
      const r = await processRow(row, results, options);
      if (r.outcome === 'imported') {
        report.imported.push(row.job_id);
        report.chapters += r.chapters ?? 0;
        report.chars += r.chars ?? 0;
      } else if (r.outcome === 'failed') report.failed.push(row.job_id);
      else (report.skipped[r.reason ?? 'unknown'] ??= []).push(row.job_id);
    }
  };
  await Promise.all(Array.from({ length: options.concurrency }, worker));
  await writeFile(options.report, JSON.stringify(report, null, 2));
  const skippedCounts = Object.fromEntries(
    Object.entries(report.skipped).map(([k, v]) => [k, v.length])
  );
  log.info(
    {
      event: 'novels.import',
      operation: 'novels.import.summary',
      outcome: report.failed.length ? 'failed' : 'succeeded',
      stage: report.mode,
      imported_count: report.imported.length,
      failed_count: report.failed.length,
      skipped_count: Object.values(skippedCounts).reduce((sum, n) => sum + n, 0),
      chapter_count: report.chapters,
      duration_ms: Math.round(performance.now() - started),
    },
    'novel import finished'
  );
  return report.failed.length ? 'partial' : 'success';
}

// 独立脚本的观测边界：与图片广场种子导入一致（结果进 pino 与后台任务指标）
const observationStartedAt = performance.now();
const stopObservability = startStandaloneObservability();
let outcome: 'success' | 'partial' | 'error' = 'success';
let terminalError: unknown;
try {
  outcome = await main();
} catch (err) {
  outcome = 'error';
  terminalError = err;
  // 错误正文会被日志脱敏，原因用结构化字段写出来，便于操作人看懂为什么停
  const malformed = err instanceof ResultsMalformedError ? err.malformedLines : undefined;
  log.error(
    {
      event: 'novels.import',
      operation: 'novels.import.summary',
      outcome: 'failed',
      error_code: malformed !== undefined ? 'results_malformed' : 'import_aborted',
      malformed_count: malformed,
      err,
    },
    malformed !== undefined ? '打标结果文件有坏行，导入中止' : 'novel import aborted'
  );
} finally {
  await prisma.$disconnect();
}
observeBackgroundRun({
  job: 'novel_import',
  outcome,
  startedAt: observationStartedAt,
  error: terminalError,
});
await stopObservability();
process.exitCode = outcome === 'success' ? 0 : 1;
