import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CREATOR_ASSISTANT_DEFAULT_WELCOME,
  CREATOR_ASSISTANT_MANUAL_BUNDLE_KEY,
  CreatorAssistantManualBundleSchema,
  type CreatorAssistantDocData,
  type CreatorAssistantManualModule,
  type CreatorAssistantManualTreeData,
} from '@miniapp/shared';
import { observedFetch } from '../../platform/observability/fetch.js';
import { observation } from '../../platform/observability/runtime.js';
import {
  fetchRuntimeConfigEntryStrict,
  type RuntimeConfigEntry,
} from '../../platform/runtime-config.js';

interface RawManifestAsset {
  id: string;
  title: string;
  path: string;
}

interface RawManifestChild {
  id: string;
  title: string;
  path: string;
  rag_include?: boolean;
}

interface RawManifestModule {
  id: string;
  title: string;
  path: string;
  rag_include?: boolean;
  children: RawManifestChild[];
}

interface RawManifest {
  doc_id: string;
  title: string;
  updated_at: string;
  assistant_policy?: {
    name?: string;
    welcome_message?: string;
    escalation_notice?: string;
    system_prompt_path?: string;
  };
  entry: { id: string; title: string; path: string };
  assets: RawManifestAsset[];
  modules: RawManifestModule[];
}

export interface LoadedCreatorManual {
  tree: CreatorAssistantManualTreeData;
  docTitles: Map<string, string>;
  assetPaths: Set<string>;
  ragKnowledgeBase: string;
  systemPromptTemplate: string;
  sourceKind: 'remote' | 'local_override' | 'managed_config' | 'builtin';
  sourceVersion?: number;
}

const BUILTIN_MANUAL_DIR = fileURLToPath(new URL('./manual', import.meta.url));
const REMOTE_TTL_MS = 5 * 60_000;
const REMOTE_FETCH_TIMEOUT_MS = 8_000;
const MANAGED_CONFIG_TTL_MS = 60_000;
const MANAGED_CONFIG_TIMEOUT_MS = 3_000;

interface CacheState {
  key: string;
  mtimeMs: number | null;
  sourceVersion: number | null;
  bundleFiles: Readonly<Record<string, string>> | null;
  expiresAt: number;
  manual: LoadedCreatorManual;
  docCache: Map<string, string>;
  assetCache: Map<string, string>;
}

type ManagedConfigFetcher = (
  key: string,
  signal?: AbortSignal
) => Promise<RuntimeConfigEntry | null>;

let cached: CacheState | null = null;
let inflightLoad: Promise<CacheState> | null = null;
let managedConfigFetcher: ManagedConfigFetcher = fetchRuntimeConfigEntryStrict;

/** 只放行规范相对路径，禁止路径穿越和绝对路径。 */
export function isSafeRelativePath(rel: string): boolean {
  if (!rel || rel.startsWith('/') || rel.includes('\\') || rel.includes('\0')) return false;
  const parts = rel.split('/');
  return parts.every((part) => part.length > 0 && part !== '.' && part !== '..');
}

export function stripFrontmatter(markdown: string): string {
  const normalized = markdown.replace(/^\uFEFF/, '');
  if (!normalized.startsWith('---\n') && !normalized.startsWith('---\r\n')) return normalized;
  const match = normalized.match(/^---\r?\n[\s\S]*?\r?\n---\r?\n*/);
  return match ? normalized.slice(match[0].length) : normalized;
}

/** 从 assistant-system-prompt.md 提取围栏里的纯净 System Prompt；若文件本身已是纯文本则原样返回。 */
export function extractSystemPromptBody(raw: string): string {
  const fenced = raw.match(/```text\r?\n([\s\S]*?)\r?\n```/);
  return (fenced?.[1] ?? raw).trim();
}

async function readLocalText(baseDir: string, rel: string): Promise<string> {
  if (!isSafeRelativePath(rel)) throw new Error('manual_invalid_path');
  const full = path.resolve(baseDir, rel);
  const rootWithSep = baseDir.endsWith(path.sep) ? baseDir : `${baseDir}${path.sep}`;
  if (full !== baseDir && !full.startsWith(rootWithSep)) throw new Error('manual_invalid_path');
  return readFile(full, 'utf8');
}

async function readRemoteText(baseUrl: string, rel: string): Promise<string> {
  if (!isSafeRelativePath(rel)) throw new Error('manual_invalid_path');
  const normalizedBase = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
  const url = new URL(rel, normalizedBase);
  const res = await observedFetch(
    'creator.assistant.manual_remote',
    url,
    { signal: AbortSignal.timeout(REMOTE_FETCH_TIMEOUT_MS) },
    { provider: 'creator_manual' }
  );
  if (!res.ok) throw new Error(`manual_remote_http_${res.status}`);
  return res.text();
}

function buildTreeAndMaps(manifest: RawManifest) {
  const docTitles = new Map<string, string>();
  const ragDocPaths: Array<{ title: string; path: string }> = [];
  docTitles.set(manifest.entry.path, manifest.entry.title);
  ragDocPaths.push({ title: manifest.entry.title, path: manifest.entry.path });

  const modules: CreatorAssistantManualModule[] = manifest.modules.map((mod) => {
    docTitles.set(mod.path, mod.title);
    if (mod.rag_include !== false) ragDocPaths.push({ title: mod.title, path: mod.path });
    const children = mod.children.map((child) => {
      docTitles.set(child.path, child.title);
      if (child.rag_include !== false) ragDocPaths.push({ title: child.title, path: child.path });
      return {
        id: child.id,
        title: child.title,
        path: child.path,
        ...(child.rag_include === undefined ? {} : { rag_include: child.rag_include }),
      };
    });
    return { id: mod.id, title: mod.title, path: mod.path, children };
  });

  const assetPaths = new Set(
    manifest.assets
      .map((asset) => asset.path)
      .filter((p) => isSafeRelativePath(p) && p.endsWith('.svg'))
  );

  const tree: CreatorAssistantManualTreeData = {
    doc_id: manifest.doc_id,
    title: manifest.title,
    updated_at: manifest.updated_at,
    assistant_name: manifest.assistant_policy?.name?.trim() || '写卡助手',
    welcome_message:
      manifest.assistant_policy?.welcome_message?.trim() || CREATOR_ASSISTANT_DEFAULT_WELCOME,
    escalation_notice:
      manifest.assistant_policy?.escalation_notice?.trim() ||
      '写卡助手只负责解答疑惑；遇到 Bug 或提产品建议，请前往「旧客服系统」',
    entry: {
      id: manifest.entry.id,
      title: manifest.entry.title,
      path: manifest.entry.path,
    },
    modules,
  };

  return { tree, docTitles, assetPaths, ragDocPaths };
}

async function loadFromReader(
  sourceKind: LoadedCreatorManual['sourceKind'],
  reader: (rel: string) => Promise<string>
): Promise<{
  manual: LoadedCreatorManual;
  docCache: Map<string, string>;
}> {
  const manifestRaw = await reader('manifest.json');
  const manifest = JSON.parse(manifestRaw) as RawManifest;
  const { tree, docTitles, assetPaths, ragDocPaths } = buildTreeAndMaps(manifest);

  const promptPath = manifest.assistant_policy?.system_prompt_path || 'assistant-system-prompt.md';
  const promptRaw = await reader(promptPath);
  const systemPromptTemplate = extractSystemPromptBody(promptRaw);

  const docCache = new Map<string, string>();
  const ragBlocks = await Promise.all(
    ragDocPaths.map(async (item) => {
      const raw = await reader(item.path);
      const body = stripFrontmatter(raw).trim();
      docCache.set(item.path, body);
      return `=== 文档：${item.title} (${item.path}) ===\n\n${body}`;
    })
  );

  return {
    manual: {
      tree,
      docTitles,
      assetPaths,
      ragKnowledgeBase: ragBlocks.join('\n\n'),
      systemPromptTemplate,
      sourceKind,
    },
    docCache,
  };
}

function resolveManualSource(): {
  kind: LoadedCreatorManual['sourceKind'];
  location: string;
} {
  const remote = process.env.CREATOR_MANUAL_BASE_URL?.trim();
  if (remote) return { kind: 'remote', location: remote };
  const overrideDir = process.env.CREATOR_MANUAL_DIR?.trim();
  if (overrideDir) return { kind: 'local_override', location: path.resolve(overrideDir) };
  return { kind: 'builtin', location: BUILTIN_MANUAL_DIR };
}

async function loadBuiltinState(ttlMs: number = Number.POSITIVE_INFINITY): Promise<CacheState> {
  const info = await stat(path.join(BUILTIN_MANUAL_DIR, 'manifest.json'));
  const { manual, docCache } = await loadFromReader('builtin', (rel) =>
    readLocalText(BUILTIN_MANUAL_DIR, rel)
  );
  cached = {
    key: `builtin:${BUILTIN_MANUAL_DIR}`,
    mtimeMs: info.mtimeMs,
    sourceVersion: null,
    bundleFiles: null,
    expiresAt: ttlMs === Number.POSITIVE_INFINITY ? ttlMs : Date.now() + ttlMs,
    manual,
    docCache,
    assetCache: new Map(),
  };
  return cached;
}

async function loadRemoteWithFallback(key: string, baseUrl: string): Promise<CacheState> {
  try {
    const { manual, docCache } = await loadFromReader('remote', (rel) =>
      readRemoteText(baseUrl, rel)
    );
    cached = {
      key,
      mtimeMs: null,
      sourceVersion: null,
      bundleFiles: null,
      expiresAt: Date.now() + REMOTE_TTL_MS,
      manual,
      docCache,
      assetCache: new Map(),
    };
    return cached;
  } catch {
    if (cached && cached.key === key) {
      cached.expiresAt = Date.now() + 60_000;
      return cached;
    }
    return loadBuiltinState(60_000);
  }
}

async function loadManagedWithFallback(): Promise<CacheState> {
  const managedKey = `managed_config:${CREATOR_ASSISTANT_MANUAL_BUNDLE_KEY}`;
  try {
    const entry = await managedConfigFetcher(
      CREATOR_ASSISTANT_MANUAL_BUNDLE_KEY,
      AbortSignal.timeout(MANAGED_CONFIG_TIMEOUT_MS)
    );
    if (!entry) return loadBuiltinState(MANAGED_CONFIG_TTL_MS);
    if (cached && cached.key === managedKey && cached.sourceVersion === entry.version) {
      cached.expiresAt = Date.now() + MANAGED_CONFIG_TTL_MS;
      return cached;
    }
    const parsed = CreatorAssistantManualBundleSchema.safeParse(entry.value);
    if (!parsed.success) {
      observation.emit(
        'creator_assistant.manual.degraded',
        'creator_assistant.manual',
        {
          outcome: 'degraded',
          outcome_known: true,
          code: 'invalid_config',
          resource: CREATOR_ASSISTANT_MANUAL_BUNDLE_KEY,
          config_version: entry.version,
        },
        'warn'
      );
      return loadBuiltinState(MANAGED_CONFIG_TTL_MS);
    }
    const files = parsed.data.files;
    const { manual, docCache } = await loadFromReader('managed_config', async (rel) => {
      if (!isSafeRelativePath(rel)) throw new Error('manual_invalid_path');
      const content = files[rel];
      if (typeof content !== 'string') throw new Error(`manual_missing_file:${rel}`);
      return content;
    });
    cached = {
      key: managedKey,
      mtimeMs: null,
      sourceVersion: entry.version,
      bundleFiles: files,
      expiresAt: Date.now() + MANAGED_CONFIG_TTL_MS,
      manual: { ...manual, sourceVersion: entry.version },
      docCache,
      assetCache: new Map(),
    };
    return cached;
  } catch (err) {
    if (cached && cached.key === managedKey) {
      cached.expiresAt = Date.now() + MANAGED_CONFIG_TTL_MS;
      return cached;
    }
    observation.emit(
      'creator_assistant.manual.degraded',
      'creator_assistant.manual',
      {
        outcome: 'degraded',
        outcome_known: false,
        code: 'read_failed',
        resource: CREATOR_ASSISTANT_MANUAL_BUNDLE_KEY,
        err,
      },
      'warn'
    );
    return loadBuiltinState(MANAGED_CONFIG_TTL_MS);
  }
}

async function loadState(): Promise<CacheState> {
  const source = resolveManualSource();
  const key = `${source.kind}:${source.location}`;
  const now = Date.now();

  if (cached) {
    if (source.kind === 'remote' && cached.key === key && now < cached.expiresAt) return cached;
    if (source.kind === 'local_override' && cached.key === key) {
      try {
        const info = await stat(path.join(source.location, 'manifest.json'));
        if (cached.mtimeMs === info.mtimeMs) return cached;
      } catch {
        // 外部覆盖目录缺失时重新加载
      }
    }
    if (source.kind === 'builtin' && now < cached.expiresAt) {
      if (cached.key === `managed_config:${CREATOR_ASSISTANT_MANUAL_BUNDLE_KEY}`) return cached;
      if (cached.key === key) return cached;
    }
  }

  if (inflightLoad) return inflightLoad;
  inflightLoad = (async () => {
    try {
      if (source.kind === 'remote') return await loadRemoteWithFallback(key, source.location);
      if (source.kind === 'local_override') {
        const info = await stat(path.join(source.location, 'manifest.json'));
        const { manual, docCache } = await loadFromReader(source.kind, (rel) =>
          readLocalText(source.location, rel)
        );
        cached = {
          key,
          mtimeMs: info.mtimeMs,
          sourceVersion: null,
          bundleFiles: null,
          expiresAt: Number.POSITIVE_INFINITY,
          manual,
          docCache,
          assetCache: new Map(),
        };
        return cached;
      }
      return await loadManagedWithFallback();
    } finally {
      inflightLoad = null;
    }
  })();
  return inflightLoad;
}

function readByActiveSource(state: CacheState, rel: string): Promise<string> {
  if (state.manual.sourceKind === 'managed_config') {
    const content = state.bundleFiles?.[rel];
    if (typeof content !== 'string') return Promise.reject(new Error(`manual_missing_file:${rel}`));
    return Promise.resolve(content);
  }
  if (state.manual.sourceKind === 'remote') {
    return readRemoteText(process.env.CREATOR_MANUAL_BASE_URL!.trim(), rel);
  }
  const baseDir =
    state.manual.sourceKind === 'local_override'
      ? path.resolve(process.env.CREATOR_MANUAL_DIR!.trim())
      : BUILTIN_MANUAL_DIR;
  return readLocalText(baseDir, rel);
}

export function resetCreatorManualCacheForTests(): void {
  cached = null;
  inflightLoad = null;
  managedConfigFetcher = fetchRuntimeConfigEntryStrict;
}

export function setCreatorManualManagedConfigFetcherForTests(fetcher: ManagedConfigFetcher): void {
  managedConfigFetcher = fetcher;
}

export async function getCreatorManual(): Promise<LoadedCreatorManual> {
  return (await loadState()).manual;
}

export async function getCreatorManualDoc(
  docPath: string
): Promise<CreatorAssistantDocData | null> {
  if (!isSafeRelativePath(docPath)) return null;
  const state = await loadState();
  const title = state.manual.docTitles.get(docPath);
  if (!title) return null;

  let markdown = state.docCache.get(docPath);
  if (markdown === undefined) {
    markdown = stripFrontmatter(await readByActiveSource(state, docPath)).trim();
    state.docCache.set(docPath, markdown);
  }
  return {
    path: docPath,
    title,
    markdown,
    updated_at: state.manual.tree.updated_at,
  };
}

export async function getCreatorManualAssetSvg(assetPath: string): Promise<string | null> {
  if (!isSafeRelativePath(assetPath)) return null;
  const state = await loadState();
  if (!state.manual.assetPaths.has(assetPath)) return null;

  let svg = state.assetCache.get(assetPath);
  if (svg === undefined) {
    svg = await readByActiveSource(state, assetPath);
    state.assetCache.set(assetPath, svg);
  }
  return svg;
}
