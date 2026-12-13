import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CREATOR_ASSISTANT_DEFAULT_WELCOME,
  type CreatorAssistantDocData,
  type CreatorAssistantManualModule,
  type CreatorAssistantManualTreeData,
} from '@miniapp/shared';
import { observedFetch } from '../../platform/observability/fetch.js';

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
  sourceKind: 'remote' | 'local_override' | 'builtin';
}

const BUILTIN_MANUAL_DIR = fileURLToPath(new URL('./manual', import.meta.url));
const REMOTE_TTL_MS = 5 * 60_000;
const REMOTE_FETCH_TIMEOUT_MS = 8_000;

interface CacheState {
  key: string;
  mtimeMs: number | null;
  expiresAt: number;
  manual: LoadedCreatorManual;
  docCache: Map<string, string>;
  assetCache: Map<string, string>;
}

let cached: CacheState | null = null;
let inflightLoad: Promise<CacheState> | null = null;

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

async function loadState(): Promise<CacheState> {
  const source = resolveManualSource();
  const key = `${source.kind}:${source.location}`;
  const now = Date.now();

  if (cached && cached.key === key) {
    if (source.kind === 'remote') {
      if (now < cached.expiresAt) return cached;
    } else {
      try {
        const info = await stat(path.join(source.location, 'manifest.json'));
        if (cached.mtimeMs === info.mtimeMs) return cached;
      } catch {
        // 外部覆盖目录缺失时退回 builtin
      }
    }
  }

  if (inflightLoad) return inflightLoad;
  inflightLoad = (async () => {
    try {
      if (source.kind === 'remote') {
        try {
          const { manual, docCache } = await loadFromReader('remote', (rel) =>
            readRemoteText(source.location, rel)
          );
          const next: CacheState = {
            key,
            mtimeMs: null,
            expiresAt: Date.now() + REMOTE_TTL_MS,
            manual,
            docCache,
            assetCache: new Map(),
          };
          cached = next;
          return next;
        } catch {
          // 远程热更新失败：有旧缓存先续用 1 分钟，否则安全降级回内置版本
          if (cached && cached.key === key) {
            cached.expiresAt = Date.now() + 60_000;
            return cached;
          }
          const builtinInfo = await stat(path.join(BUILTIN_MANUAL_DIR, 'manifest.json'));
          const { manual, docCache } = await loadFromReader('builtin', (rel) =>
            readLocalText(BUILTIN_MANUAL_DIR, rel)
          );
          const fallback: CacheState = {
            key: `builtin:${BUILTIN_MANUAL_DIR}`,
            mtimeMs: builtinInfo.mtimeMs,
            expiresAt: Date.now() + 60_000,
            manual,
            docCache,
            assetCache: new Map(),
          };
          cached = fallback;
          return fallback;
        }
      }

      const dir = source.location;
      const info = await stat(path.join(dir, 'manifest.json'));
      const { manual, docCache } = await loadFromReader(source.kind, (rel) =>
        readLocalText(dir, rel)
      );
      const next: CacheState = {
        key,
        mtimeMs: info.mtimeMs,
        expiresAt: Number.POSITIVE_INFINITY,
        manual,
        docCache,
        assetCache: new Map(),
      };
      cached = next;
      return next;
    } finally {
      inflightLoad = null;
    }
  })();
  return inflightLoad;
}

export function resetCreatorManualCacheForTests(): void {
  cached = null;
  inflightLoad = null;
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
    const raw =
      state.manual.sourceKind === 'remote'
        ? await readRemoteText(process.env.CREATOR_MANUAL_BASE_URL!.trim(), docPath)
        : await readLocalText(
            state.manual.sourceKind === 'local_override'
              ? path.resolve(process.env.CREATOR_MANUAL_DIR!.trim())
              : BUILTIN_MANUAL_DIR,
            docPath
          );
    markdown = stripFrontmatter(raw).trim();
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
    svg =
      state.manual.sourceKind === 'remote'
        ? await readRemoteText(process.env.CREATOR_MANUAL_BASE_URL!.trim(), assetPath)
        : await readLocalText(
            state.manual.sourceKind === 'local_override'
              ? path.resolve(process.env.CREATOR_MANUAL_DIR!.trim())
              : BUILTIN_MANUAL_DIR,
            assetPath
          );
    state.assetCache.set(assetPath, svg);
  }
  return svg;
}
