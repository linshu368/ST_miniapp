import dotenv from 'dotenv';
import { existsSync } from 'node:fs';
import { Buffer } from 'node:buffer';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { Agent, ProxyAgent, setGlobalDispatcher } from 'undici';
import {
  generateCoverThumbnail,
  generatePlazaFeedThumbnail,
  toStaticThumbPath,
} from '../lib/image-thumbnail.js';

type BucketTarget = 'character-assets' | 'character-covers' | 'image-plaza';

interface CliOptions {
  buckets: BucketTarget[];
  dryRun: boolean;
  force: boolean;
  limit: number | null;
  concurrency: number;
  envFile: string | null;
}

interface BucketSummary {
  bucket: BucketTarget;
  scanned: number;
  skipped: number;
  succeeded: number;
  failed: number;
  failures: Array<{ id: string; path: string; reason: string }>;
}

const IMAGE_EXT_RE = /\.(?:png|jpe?g|webp)$/i;
const PAGE_SIZE = 200;

function printUsage(): void {
  console.log(
    [
      'Usage: pnpm --filter @miniapp/backend images:backfill-thumbs -- --bucket <name> [options]',
      '  --bucket <character-assets|character-covers|image-plaza|all>',
      '  --dry-run            Only inspect candidates without uploading or updating DB',
      '  --limit <N>          Process at most N items per bucket',
      '  --concurrency <N>    Parallel workers (1..12, default 6)',
      '  --force              Regenerate existing thumbs in character-assets',
      '  --env-file <path>    Load SUPABASE_URL & SUPABASE_SERVICE_ROLE_KEY from env file',
    ].join('\n')
  );
}

function parseCli(argv: string[]): CliOptions | null {
  let bucketArg = '';
  let dryRun = false;
  let force = false;
  let limit: number | null = null;
  let concurrency = 6;
  let envFile: string | null = null;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg === '--') continue;
    if (arg === '--help' || arg === '-h') return null;
    if (arg === '--dry-run') dryRun = true;
    else if (arg === '--force') force = true;
    else if (arg === '--bucket') bucketArg = argv[++i] ?? '';
    else if (arg === '--limit') {
      const parsed = Number(argv[++i]);
      if (!Number.isInteger(parsed) || parsed <= 0) throw new Error('Invalid --limit value');
      limit = parsed;
    } else if (arg === '--concurrency') {
      const parsed = Number(argv[++i]);
      if (!Number.isInteger(parsed) || parsed < 1 || parsed > 12) {
        throw new Error('Invalid --concurrency value (expected 1..12)');
      }
      concurrency = parsed;
    } else if (arg === '--env-file') {
      envFile = argv[++i] ?? null;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  const allBuckets: BucketTarget[] = ['character-assets', 'character-covers', 'image-plaza'];
  const buckets: BucketTarget[] =
    bucketArg === 'all'
      ? allBuckets
      : allBuckets.includes(bucketArg as BucketTarget)
        ? [bucketArg as BucketTarget]
        : [];
  if (!buckets.length) throw new Error('Missing or invalid --bucket');
  return { buckets, dryRun, force, limit, concurrency, envFile };
}

async function runPool<T>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T) => Promise<void>
): Promise<void> {
  let cursor = 0;
  const count = Math.min(concurrency, items.length);
  await Promise.all(
    Array.from({ length: count }, async () => {
      while (cursor < items.length) {
        const item = items[cursor++]!;
        await worker(item);
      }
    })
  );
}

async function listBucketFiles(
  supabase: SupabaseClient,
  bucket: string,
  prefix = ''
): Promise<string[]> {
  const files: string[] = [];
  let offset = 0;
  while (true) {
    const { data, error } = await supabase.storage
      .from(bucket)
      .list(prefix, { limit: 1000, offset, sortBy: { column: 'name', order: 'asc' } });
    if (error) throw new Error(`list ${bucket}/${prefix} failed: ${error.message}`);
    const entries = data ?? [];
    for (const entry of entries) {
      if (!entry.name) continue;
      const fullPath = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.id === null) {
        const nested = await listBucketFiles(supabase, bucket, fullPath);
        files.push(...nested);
      } else {
        files.push(fullPath);
      }
    }
    if (entries.length < 1000) break;
    offset += entries.length;
  }
  return files;
}

async function downloadObjectBytes(
  supabase: SupabaseClient,
  bucket: string,
  storagePath: string
): Promise<Buffer> {
  const { data, error } = await supabase.storage.from(bucket).download(storagePath);
  if (error || !data) throw new Error(error?.message ?? 'empty download');
  return Buffer.from(await data.arrayBuffer());
}

async function uploadThumbBytes(
  supabase: SupabaseClient,
  bucket: string,
  thumbPath: string,
  bytes: Buffer
): Promise<void> {
  const { error } = await supabase.storage.from(bucket).upload(thumbPath, bytes, {
    contentType: 'image/webp',
    cacheControl: '31536000',
    upsert: true,
  });
  if (error) throw new Error(error.message);
}

async function backfillCharacterAssets(
  supabase: SupabaseClient,
  opts: CliOptions
): Promise<BucketSummary> {
  const bucket = process.env.CHARACTER_STORAGE_BUCKET || 'character-assets';
  const allFiles = await listBucketFiles(supabase, bucket);
  const existingThumbs = new Set(allFiles.filter((p) => p.startsWith('thumbs/')));
  const originals = allFiles.filter((p) => !p.startsWith('thumbs/') && IMAGE_EXT_RE.test(p));
  const pending = opts.force
    ? originals
    : originals.filter((p) => !existingThumbs.has(toStaticThumbPath(p)));
  const targets = opts.limit ? pending.slice(0, opts.limit) : pending;

  const summary: BucketSummary = {
    bucket: 'character-assets',
    scanned: originals.length,
    skipped: originals.length - pending.length,
    succeeded: 0,
    failed: 0,
    failures: [],
  };
  if (opts.dryRun) {
    console.log(
      `[dry-run][character-assets] total=${originals.length} existing_thumbs=${summary.skipped} to_process=${targets.length}`
    );
    return summary;
  }

  await runPool(targets, opts.concurrency, async (storagePath) => {
    try {
      const bytes = await downloadObjectBytes(supabase, bucket, storagePath);
      const thumb = await generateCoverThumbnail(bytes);
      await uploadThumbBytes(supabase, bucket, toStaticThumbPath(storagePath), thumb.bytes);
      summary.succeeded += 1;
    } catch (err) {
      summary.failed += 1;
      summary.failures.push({
        id: storagePath,
        path: storagePath,
        reason: err instanceof Error ? err.message : String(err),
      });
    }
  });
  return summary;
}

async function backfillDbBucket(
  supabase: SupabaseClient,
  opts: CliOptions,
  spec: {
    bucket: 'character-covers' | 'image-plaza';
    schema: 'app_core' | 'media_plaza';
    table: 'character_cover_assets' | 'image_plaza_artifacts';
    generate: (bytes: Buffer) => Promise<{ bytes: Buffer }>;
  }
): Promise<BucketSummary> {
  const db = supabase.schema(spec.schema);
  const summary: BucketSummary = {
    bucket: spec.bucket,
    scanned: 0,
    skipped: 0,
    succeeded: 0,
    failed: 0,
    failures: [],
  };
  let lastId = '';

  while (opts.limit === null || summary.scanned < opts.limit) {
    const remaining =
      opts.limit === null ? PAGE_SIZE : Math.min(PAGE_SIZE, opts.limit - summary.scanned);
    let query = db
      .from(spec.table)
      .select('id,storage_path')
      .is('thumb_storage_path', null)
      .order('id', { ascending: true })
      .limit(remaining);
    if (lastId) query = query.gt('id', lastId);

    const { data, error } = await query;
    if (error) throw new Error(`read ${spec.schema}.${spec.table} failed: ${error.message}`);
    const rows = (data ?? []) as Array<{ id: string; storage_path: string }>;
    if (!rows.length) break;
    lastId = rows[rows.length - 1]!.id;
    summary.scanned += rows.length;

    if (opts.dryRun) continue;

    await runPool(rows, opts.concurrency, async (row) => {
      const thumbPath = toStaticThumbPath(row.storage_path);
      try {
        const bytes = await downloadObjectBytes(supabase, spec.bucket, row.storage_path);
        const thumb = await spec.generate(bytes);
        await uploadThumbBytes(supabase, spec.bucket, thumbPath, thumb.bytes);
        const { error: updateError } = await db
          .from(spec.table)
          .update({ thumb_storage_path: thumbPath })
          .eq('id', row.id);
        if (updateError) throw new Error(updateError.message);
        summary.succeeded += 1;
      } catch (err) {
        summary.failed += 1;
        summary.failures.push({
          id: row.id,
          path: row.storage_path,
          reason: err instanceof Error ? err.message : String(err),
        });
      }
    });
    console.log(
      `[${spec.bucket}] scanned=${summary.scanned} succeeded=${summary.succeeded} failed=${summary.failed}`
    );
  }

  if (opts.dryRun) {
    console.log(`[dry-run][${spec.bucket}] pending_null_rows=${summary.scanned}`);
  }
  return summary;
}

async function main(): Promise<void> {
  const opts = parseCli(process.argv.slice(2));
  if (!opts) {
    printUsage();
    return;
  }
  if (opts.envFile) {
    if (!existsSync(opts.envFile)) throw new Error(`Env file not found: ${opts.envFile}`);
    dotenv.config({ path: opts.envFile, override: true });
  } else {
    dotenv.config();
  }

  const outboundProxy = process.env.HTTPS_PROXY?.trim() || process.env.HTTP_PROXY?.trim() || '';
  if (outboundProxy) {
    setGlobalDispatcher(new ProxyAgent(outboundProxy));
  } else {
    setGlobalDispatcher(new Agent({ keepAliveTimeout: 30_000, keepAliveMaxTimeout: 60_000 }));
  }

  const supabaseUrl = process.env.SUPABASE_URL?.trim();
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!supabaseUrl || !serviceRoleKey) {
    throw new Error('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required');
  }

  const supabase = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const summaries: BucketSummary[] = [];
  for (const bucket of opts.buckets) {
    if (bucket === 'character-assets') {
      summaries.push(await backfillCharacterAssets(supabase, opts));
    } else if (bucket === 'character-covers') {
      summaries.push(
        await backfillDbBucket(supabase, opts, {
          bucket: 'character-covers',
          schema: 'app_core',
          table: 'character_cover_assets',
          generate: generateCoverThumbnail,
        })
      );
    } else {
      summaries.push(
        await backfillDbBucket(supabase, opts, {
          bucket: 'image-plaza',
          schema: 'media_plaza',
          table: 'image_plaza_artifacts',
          generate: generatePlazaFeedThumbnail,
        })
      );
    }
  }

  console.log(JSON.stringify({ dryRun: opts.dryRun, summaries }, null, 2));
  if (summaries.some((s) => s.failed > 0)) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
});
