/**
 * 小说导入 SOP（人工执行，不在产品请求路径上）。只认原始导入格式（见 features/novels/import-file.ts）：
 *
 *   1. 整份校验：任何一行格式不对就整体中止，报告里列出行号和原因（不含正文），一部都不写。
 *   2. 逐部处理：标签带「涉未成年」「萝莉」或 source_key 在 --exclude-jobs 清单里的不导入；
 *      全文分章（每章 ≤ 1 万字，按段落 / 句末切），自检（非空白字符一个不少）不过就跳过；简介取正文前 100 字。
 *   3. 写库：不带 --apply 只演练（不连库）；--apply 需要 --target 与当前数据库一致，生产还要 --confirm-production。
 *      每部一次 app_core.import_novel（同 source_key 幂等覆盖），并发 --concurrency（默认 4），单次 30s，失败重试 2 次。
 *
 * 例：pnpm --filter @miniapp/backend exec tsx src/scripts/import-novels.ts \
 *       --input novels.raw.jsonl --exclude-jobs 不导入清单.txt --report report.json
 *     railway run -- pnpm --filter @miniapp/backend exec tsx src/scripts/import-novels.ts \
 *       --input novels.raw.jsonl --exclude-jobs 不导入清单.txt --report report.json --apply --target test
 */
import '../instrumentation.js';
import '../platform/config.js';
import { readFile, writeFile } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';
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
  parseJobList,
  readRawFile,
  type RawNovel,
} from '../features/novels/import-file.js';
import {
  chapterFingerprint,
  openingSummary,
  splitChapters,
  verifyChapters,
} from '../features/novels/chapters.js';

const log = createLogger('novels-import');
const CALL_MS = 30_000;
const RETRIES = 2;
const MAX_REPORTED_ERRORS = 200;

interface Options {
  input: string;
  report: string;
  excludeJobs?: string;
  target: 'test' | 'production' | null;
  concurrency: number;
}

/** 原始文件格式不对：整体中止 */
class RawFileInvalidError extends Error {
  constructor(readonly invalidLines: number) {
    super(`raw_file_invalid_lines:${invalidLines}`);
  }
}

function parseArgs(argv: string[]): Options {
  const get = (flag: string) => {
    const i = argv.indexOf(flag);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const required = (flag: string) => {
    const v = get(flag);
    if (!v) throw new Error(`missing ${flag}`);
    return v;
  };
  let target: Options['target'] = null;
  if (argv.includes('--apply')) {
    const requested = get('--target');
    if (requested !== 'test' && requested !== 'production')
      throw new Error('apply_requires_explicit_target');
    if (requested !== config.database.target)
      throw new Error(
        `apply_target_mismatch:requested=${requested},configured=${config.database.target}`
      );
    if (requested === 'production' && !argv.includes('--confirm-production'))
      throw new Error('production_apply_requires_confirm_production');
    target = requested;
  }
  return {
    input: required('--input'),
    report: required('--report'),
    excludeJobs: get('--exclude-jobs'),
    target,
    concurrency: Math.min(8, Math.max(1, Number(get('--concurrency') ?? 4))),
  };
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

function prepare(novel: RawNovel, excluded: ReadonlySet<string>): Prepared | { skip: string } {
  if (excluded.has(novel.source_key)) return { skip: 'excluded_list' };
  if (novel.tags.some((tag) => BLOCKED_TAGS.has(tag))) return { skip: 'blocked_tag' };
  const chapters = splitChapters(novel.text);
  if (!chapters.length || !verifyChapters(novel.text, chapters)) return { skip: 'split_failed' };
  const title = novel.title.trim();
  const sourceTitle = novel.source_title ?? title;
  return {
    sourceKey: novel.source_key,
    sourceTitle,
    title,
    summary: openingSummary(novel.text, [sourceTitle, title]),
    tags: novel.tags,
    stars: novel.stars,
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

type Outcome = { outcome: 'imported'; chapters: number } | { outcome: 'skipped'; reason: string };

async function processNovel(
  novel: RawNovel,
  excluded: ReadonlySet<string>,
  apply: boolean
): Promise<Outcome> {
  const started = performance.now();
  const fields = {
    event: 'novels.import',
    operation: 'novels.import.novel',
    source_key: novel.source_key,
  };
  const prepared = prepare(novel, excluded);
  if ('skip' in prepared) {
    log.info({ ...fields, outcome: 'skipped', skip_reason: prepared.skip }, 'novel skipped');
    return { outcome: 'skipped', reason: prepared.skip };
  }
  if (apply) await write(prepared);
  log.info(
    {
      ...fields,
      outcome: 'succeeded',
      chapter_count: prepared.chapters.length,
      char_count: prepared.chapters.reduce((sum, c) => sum + c.length, 0),
      duration_ms: Math.round(performance.now() - started),
    },
    apply ? 'novel imported' : 'novel prepared (dry-run)'
  );
  return { outcome: 'imported', chapters: prepared.chapters.length };
}

async function main(): Promise<'success' | 'partial'> {
  const options = parseArgs(process.argv.slice(2));
  const started = performance.now();
  const { novels, errors } = readRawFile(await readFile(options.input, 'utf8'));
  const excluded = options.excludeJobs
    ? parseJobList(await readFile(options.excludeJobs, 'utf8'))
    : new Set<string>();
  const report = {
    mode: options.target ? `apply:${options.target}` : 'dry-run',
    lines_valid: novels.length,
    errors: errors.slice(0, MAX_REPORTED_ERRORS),
    error_count: errors.length,
    imported: [] as string[],
    failed: [] as string[],
    skipped: {} as Record<string, string[]>,
    chapters: 0,
  };
  if (errors.length) {
    await writeFile(options.report, JSON.stringify(report, null, 2));
    throw new RawFileInvalidError(errors.length);
  }
  let next = 0;
  const worker = async () => {
    while (next < novels.length) {
      const novel = novels[next++]!;
      try {
        const r = await processNovel(novel, excluded, options.target !== null);
        if (r.outcome === 'imported') {
          report.imported.push(novel.source_key);
          report.chapters += r.chapters;
        } else (report.skipped[r.reason] ??= []).push(novel.source_key);
      } catch (err) {
        report.failed.push(novel.source_key);
        log.error(
          {
            event: 'novels.import',
            operation: 'novels.import.novel',
            source_key: novel.source_key,
            outcome: 'failed',
            err,
          },
          'novel import failed'
        );
      }
    }
  };
  await Promise.all(Array.from({ length: options.concurrency }, worker));
  await writeFile(options.report, JSON.stringify(report, null, 2));
  log.info(
    {
      event: 'novels.import',
      operation: 'novels.import.summary',
      outcome: report.failed.length ? 'failed' : 'succeeded',
      stage: report.mode,
      imported_count: report.imported.length,
      failed_count: report.failed.length,
      skipped_count: Object.values(report.skipped).reduce((sum, ids) => sum + ids.length, 0),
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
  const invalid = err instanceof RawFileInvalidError ? err.invalidLines : undefined;
  log.error(
    {
      event: 'novels.import',
      operation: 'novels.import.summary',
      outcome: 'failed',
      error_code: invalid !== undefined ? 'raw_file_invalid' : 'import_aborted',
      malformed_count: invalid,
      err,
    },
    invalid !== undefined
      ? '原始文件格式不对，导入中止（行号和原因见报告）'
      : 'novel import aborted'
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
