import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  configMetadata,
  getDrafts,
  getManagedConfigs,
  getReleases,
  publishDraft,
  rollbackRelease,
  saveDraft,
  type ConfigDraft,
  type ManagedConfig,
} from '@miniapp/admin-client';
import {
  PLAYER_ASSISTANT_MANUAL_BUNDLE_KEY,
  PlayerAssistantManualBundleSchema,
  type PlayerAssistantManualBundle,
} from '@miniapp/shared';
import { CLI_ENVIRONMENT, withReadRetry } from '../client';
import {
  intOption,
  requiredPositional,
  stringOption,
  type CommandInput,
  type CommandSpec,
} from '../command';
import { deepEqual } from '../diff';
import { CliError } from '../errors';
import { table } from '../output';

const KEY = PLAYER_ASSISTANT_MANUAL_BUNDLE_KEY;
const DEFAULT_MANUAL_REL_PATH = 'packages/backend/src/features/player-assistant/manual';

export interface ManualFileDiffEntry {
  path: string;
  status: 'added' | 'modified' | 'removed';
  before_bytes: number;
  after_bytes: number;
}

function resolveDefaultManualDir(): string {
  let cursor = process.cwd();
  for (let i = 0; i < 6; i += 1) {
    const candidate = join(cursor, DEFAULT_MANUAL_REL_PATH);
    if (existsSync(join(candidate, 'manifest.json'))) return candidate;
    const parent = dirname(cursor);
    if (parent === cursor) break;
    cursor = parent;
  }
  return resolve(process.cwd(), DEFAULT_MANUAL_REL_PATH);
}

function resolveManualDirOption(input: CommandInput): string {
  const custom = stringOption(input, 'dir');
  return custom ? resolve(process.cwd(), custom) : resolveDefaultManualDir();
}

function collectManualFiles(
  rootDir: string,
  currentDir: string,
  out: Record<string, string>
): void {
  const entries = readdirSync(currentDir, { withFileTypes: true }).sort((a, b) =>
    a.name.localeCompare(b.name)
  );
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    const fullPath = join(currentDir, entry.name);
    if (entry.isDirectory()) {
      collectManualFiles(rootDir, fullPath, out);
      continue;
    }
    if (!entry.isFile()) continue;
    const relPath = relative(rootDir, fullPath).split('\\').join('/');
    if (relPath !== 'manifest.json' && !relPath.endsWith('.md') && !relPath.endsWith('.svg')) {
      continue;
    }
    out[relPath] = readFileSync(fullPath, 'utf8');
  }
}

export function packPlayerManualDirectory(dirPath: string): PlayerAssistantManualBundle {
  const absDir = resolve(dirPath);
  if (!existsSync(absDir) || !statSync(absDir).isDirectory()) {
    throw new CliError('not_found', `手册目录不存在：${absDir}`);
  }
  const files: Record<string, string> = {};
  collectManualFiles(absDir, absDir, files);

  let updatedAt = new Date().toISOString().slice(0, 10);
  if (files['manifest.json']) {
    try {
      const manifest = JSON.parse(files['manifest.json']) as { updated_at?: unknown };
      if (typeof manifest.updated_at === 'string' && manifest.updated_at.trim()) {
        updatedAt = manifest.updated_at.trim();
      }
    } catch {
      // 由下方 schema 统一报错
    }
  }

  const candidate = { schema_version: 1 as const, updated_at: updatedAt, files };
  const parsed = PlayerAssistantManualBundleSchema.safeParse(candidate);
  if (!parsed.success) {
    throw new CliError('validation_failed', `玩家手册目录校验未通过：${absDir}`, {
      issues: parsed.error.issues.map((issue) => ({
        path: issue.path.join('.') || '(bundle)',
        message: issue.message,
      })),
    });
  }
  return parsed.data;
}

export function diffManualBundles(
  current: PlayerAssistantManualBundle | null,
  next: PlayerAssistantManualBundle
): ManualFileDiffEntry[] {
  const beforeFiles = current?.files ?? {};
  const afterFiles = next.files;
  const allPaths = Array.from(
    new Set([...Object.keys(beforeFiles), ...Object.keys(afterFiles)])
  ).sort();
  const changes: ManualFileDiffEntry[] = [];
  for (const rel of allPaths) {
    const before = beforeFiles[rel];
    const after = afterFiles[rel];
    if (before === after) continue;
    const beforeBytes = before === undefined ? 0 : Buffer.byteLength(before, 'utf8');
    const afterBytes = after === undefined ? 0 : Buffer.byteLength(after, 'utf8');
    if (before === undefined) {
      changes.push({ path: rel, status: 'added', before_bytes: 0, after_bytes: afterBytes });
    } else if (after === undefined) {
      changes.push({ path: rel, status: 'removed', before_bytes: beforeBytes, after_bytes: 0 });
    } else {
      changes.push({
        path: rel,
        status: 'modified',
        before_bytes: beforeBytes,
        after_bytes: afterBytes,
      });
    }
  }
  return changes;
}

function formatFileDiff(changes: readonly ManualFileDiffEntry[], isFirstPublish: boolean): string {
  if (changes.length === 0) return '（与线上版本完全一致，无文件差异）';
  const header = isFirstPublish
    ? `首次发布托管手册包，共 ${changes.length} 个文件：`
    : `共 ${changes.length} 个文件有变动：`;
  const lines = changes.map((item) => {
    const sign = item.status === 'added' ? '+' : item.status === 'removed' ? '-' : '~';
    const delta = item.after_bytes - item.before_bytes;
    const deltaText = delta >= 0 ? `+${delta}B` : `${delta}B`;
    return `  ${sign} ${item.path} (${deltaText})`;
  });
  return [header, ...lines].join('\n');
}

function parsePublishedBundle(
  config: ManagedConfig | undefined
): PlayerAssistantManualBundle | null {
  if (!config?.value) return null;
  const parsed = PlayerAssistantManualBundleSchema.safeParse(config.value);
  return parsed.success ? parsed.data : null;
}

async function loadState(
  client: SupabaseClient
): Promise<{ config: ManagedConfig | undefined; draft: ConfigDraft | undefined }> {
  const [configs, drafts] = await withReadRetry(() =>
    Promise.all([getManagedConfigs(client), getDrafts(client, CLI_ENVIRONMENT)])
  );
  return {
    config: configs.find((row) => row.key === KEY),
    draft: drafts.find((row) => row.config_key === KEY && row.status === 'draft'),
  };
}

function bundleByteSize(bundle: PlayerAssistantManualBundle): number {
  return Buffer.byteLength(JSON.stringify(bundle), 'utf8');
}

export const playerManualCommands: CommandSpec[] = [
  {
    name: 'player-manual status',
    summary: '查看线上 AI玩法助手手册包当前发布版本与文件统计',
    write: false,
    async run(ctx) {
      const { client } = await ctx.auth();
      const state = await loadState(client);
      const published = parsePublishedBundle(state.config);
      const data = {
        key: KEY,
        published: Boolean(published),
        version: state.config?.version ?? null,
        updated_at: published?.updated_at ?? null,
        published_at: state.config?.updated_at ?? null,
        file_count: published ? Object.keys(published.files).length : 0,
        size_bytes: published ? bundleByteSize(published) : 0,
        has_draft: Boolean(state.draft),
      };
      return {
        data,
        human: published
          ? [
              `AI玩法助手手册包（${KEY}）`,
              `线上版本：v${data.version}　手册日期：${data.updated_at}　发布时间：${data.published_at}`,
              `文件数：${data.file_count}　总大小：${(data.size_bytes / 1024).toFixed(1)} KB　未发布草稿：${data.has_draft ? '有' : '无'}`,
            ].join('\n')
          : `线上尚未发布托管手册包（当前后端回退使用代码内置手册）。未发布草稿：${data.has_draft ? '有' : '无'}`,
      };
    },
  },
  {
    name: 'player-manual diff',
    summary: '校验本地手册目录并与线上已发布版本逐文件对比差异',
    write: false,
    options: {
      dir: { type: 'string', description: `本地手册目录（默认 ${DEFAULT_MANUAL_REL_PATH}）` },
    },
    async run(ctx, input) {
      const dir = resolveManualDirOption(input);
      const next = packPlayerManualDirectory(dir);
      const { client } = await ctx.auth();
      const state = await loadState(client);
      const current = parsePublishedBundle(state.config);
      const changes = diffManualBundles(current, next);
      return {
        data: {
          dir,
          published_version: state.config?.version ?? null,
          next_updated_at: next.updated_at,
          file_count: Object.keys(next.files).length,
          size_bytes: bundleByteSize(next),
          changes,
        },
        human: formatFileDiff(changes, current === null),
      };
    },
  },
  {
    name: 'player-manual publish',
    summary: '打包校验本地手册目录并热发布到生产（约 60 秒内生效，无需重部署后端）',
    write: true,
    options: {
      dir: { type: 'string', description: `本地手册目录（默认 ${DEFAULT_MANUAL_REL_PATH}）` },
      description: { type: 'string', description: '本次发布说明（可选）' },
      'replace-draft': { type: 'boolean', description: '存在未发布草稿时允许覆盖' },
    },
    examples: [
      'pnpm admin player-manual diff',
      'pnpm admin player-manual publish --description "同步最新玩法手册" --yes',
    ],
    async run(ctx, input) {
      const dir = resolveManualDirOption(input);
      const next = packPlayerManualDirectory(dir);
      const { client } = await ctx.auth();
      const state = await loadState(client);
      const current = parsePublishedBundle(state.config);

      if (state.draft && !input.options['replace-draft']) {
        if (!deepEqual(state.draft.value, current) && !deepEqual(state.draft.value, next)) {
          throw new CliError(
            'draft_exists',
            `AI玩法助手手册包已有一份未发布草稿（${state.draft.updated_at}），确认覆盖请加 --replace-draft`
          );
        }
      }

      const changes = diffManualBundles(current, next);
      if (changes.length === 0 && current !== null) {
        return {
          data: { published: false, reason: 'no_changes', version: state.config?.version ?? null },
          human: '本地手册与线上版本完全一致，未执行发布',
        };
      }

      const diffText = formatFileDiff(changes, current === null);
      await ctx.confirm({
        action: `热发布 AI玩法助手手册包（${Object.keys(next.files).length} 个文件，${(bundleByteSize(next) / 1024).toFixed(1)} KB）到生产`,
        human: diffText,
        preview: changes,
      });

      const draft = await saveDraft({
        client,
        environment: CLI_ENVIRONMENT,
        key: KEY,
        value: next,
        description: stringOption(input, 'description') ?? configMetadata[KEY].description,
      });
      const release = await publishDraft(client, draft.id);
      return {
        data: {
          published: true,
          key: KEY,
          release_id: release.id,
          runtime_version: release.runtime_version,
          updated_at: next.updated_at,
          file_count: Object.keys(next.files).length,
          changes,
        },
        human: `已热发布 AI玩法助手手册包，线上版本 v${release.runtime_version}（约 60 秒内生效）\n${diffText}`,
      };
    },
  },
  {
    name: 'player-manual releases',
    summary: '查看 AI玩法助手手册包发布历史',
    write: false,
    options: {
      limit: { type: 'string', description: '条数，默认 10，最多 50' },
    },
    async run(ctx, input) {
      const limit = intOption(input, 'limit', 10, 50);
      const { client } = await ctx.auth();
      const releases = await withReadRetry(() => getReleases(client, CLI_ENVIRONMENT));
      const rows = releases
        .filter((release) => release.config_key === KEY)
        .slice(0, limit)
        .map((release) => {
          const parsed = PlayerAssistantManualBundleSchema.safeParse(release.value);
          return {
            release_id: release.id,
            runtime_version: release.runtime_version,
            manual_date: parsed.success ? parsed.data.updated_at : '-',
            files: parsed.success ? Object.keys(parsed.data.files).length : 0,
            released_at: release.released_at,
            released_by: release.released_by_name,
            rollback_of: release.rollback_of_release_id ?? '',
          };
        });
      return {
        data: rows,
        human: table(rows, [
          'released_at',
          'runtime_version',
          'manual_date',
          'files',
          'released_by',
          'release_id',
        ]),
      };
    },
  },
  {
    name: 'player-manual rollback',
    summary: '回滚 AI玩法助手手册包到指定历史发布版本',
    write: true,
    positionals: [
      {
        name: 'release-id',
        description: '历史发布 ID（见 player-manual releases）',
        required: true,
      },
    ],
    async run(ctx, input) {
      const releaseId = requiredPositional(input, 'release-id');
      const { client } = await ctx.auth();
      const releases = await withReadRetry(() => getReleases(client, CLI_ENVIRONMENT));
      const target = releases.find((item) => item.id === releaseId && item.config_key === KEY);
      if (!target) {
        throw new CliError('not_found', `未找到 AI玩法助手手册包发布记录：${releaseId}`);
      }
      await ctx.confirm({
        action: `回滚 AI玩法助手手册包至历史版本 v${target.runtime_version}（${target.released_at}）`,
        human: `目标 release_id：${target.id}\n原发布人：${target.released_by_name ?? '未知'}`,
        preview: { release_id: target.id, target_version: target.runtime_version },
      });
      const result = await rollbackRelease(client, target.id);
      return {
        data: { key: KEY, release_id: result.id, runtime_version: result.runtime_version },
        human: `已回滚 AI玩法助手手册包，当前线上版本 v${result.runtime_version}（约 60 秒内生效）`,
      };
    },
  },
  {
    name: 'player-manual pull',
    summary: '将线上已发布的 AI玩法助手手册包拉取到本地目录',
    write: false,
    options: {
      dir: { type: 'string', description: '输出目录（必填）' },
    },
    async run(ctx, input) {
      const rawDir = stringOption(input, 'dir');
      if (!rawDir) throw new CliError('usage', '请通过 --dir 指定输出目录');
      const outDir = resolve(process.cwd(), rawDir);
      const { client } = await ctx.auth();
      const state = await loadState(client);
      const published = parsePublishedBundle(state.config);
      if (!published) {
        throw new CliError('not_found', '线上尚未发布托管手册包');
      }
      for (const [rel, content] of Object.entries(published.files)) {
        const dest = resolve(outDir, rel);
        if (!dest.startsWith(`${outDir}/`) && dest !== outDir) {
          throw new CliError('validation_failed', `非法输出路径：${rel}`);
        }
        mkdirSync(dirname(dest), { recursive: true });
        writeFileSync(dest, content, 'utf8');
      }
      const count = Object.keys(published.files).length;
      return {
        data: { dir: outDir, version: state.config?.version ?? null, file_count: count },
        human: `已拉取线上 v${state.config?.version} 手册包（${count} 个文件）至 ${outDir}`,
      };
    },
  },
];
