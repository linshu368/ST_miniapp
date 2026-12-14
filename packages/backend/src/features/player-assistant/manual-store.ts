import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  PLAYER_ASSISTANT_DEFAULT_WELCOME,
  type CreatorAssistantManualModule,
  type PlayerAssistantDocData,
  type PlayerAssistantManualTreeData,
} from '@miniapp/shared';
import { observedFetch } from '../../platform/observability/fetch.js';
import {
  extractSystemPromptBody,
  isSafeRelativePath,
  stripFrontmatter,
} from '../creator-assistant/manual-store.js';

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
  assets: Array<{ id: string; title: string; path: string }>;
  modules: Array<{
    id: string;
    title: string;
    path: string;
    rag_include?: boolean;
    children: Array<{ id: string; title: string; path: string; rag_include?: boolean }>;
  }>;
}

export interface LoadedPlayerManual {
  tree: PlayerAssistantManualTreeData;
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
  manual: LoadedPlayerManual;
  docCache: Map<string, string>;
  assetCache: Map<string, string>;
}

let cached: CacheState | null = null;
let inflightLoad: Promise<CacheState> | null = null;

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
    'player.assistant.manual_remote',
    url,
    { signal: AbortSignal.timeout(REMOTE_FETCH_TIMEOUT_MS) },
    { provider: 'player_manual' }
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

  const tree: PlayerAssistantManualTreeData = {
    doc_id: manifest.doc_id,
    title: manifest.title,
    updated_at: manifest.updated_at,
    assistant_name: manifest.assistant_policy?.name?.trim() || 'AI玩法助手',
    welcome_message:
      manifest.assistant_policy?.welcome_message?.trim() || PLAYER_ASSISTANT_DEFAULT_WELCOME,
    escalation_notice:
      manifest.assistant_policy?.escalation_notice?.trim() ||
      '日常玩法与使用疑惑请优先通过 AI玩法助手自助解决；提建议、优化方向或 Bug 解决请前往「我的 → 人工支持」。',
    entry: { id: manifest.entry.id, title: manifest.entry.title, path: manifest.entry.path },
    modules,
  };

  return { tree, docTitles, assetPaths, ragDocPaths };
}

async function loadFromReader(
  sourceKind: LoadedPlayerManual['sourceKind'],
  reader: (rel: string) => Promise<string>
): Promise<{ manual: LoadedPlayerManual; docCache: Map<string, string> }> {
  const manifest = JSON.parse(await reader('manifest.json')) as RawManifest;
  const { tree, docTitles, assetPaths, ragDocPaths } = buildTreeAndMaps(manifest);
  const promptPath = manifest.assistant_policy?.system_prompt_path || 'assistant-system-prompt.md';
  const systemPromptTemplate = extractSystemPromptBody(await reader(promptPath));

  const docCache = new Map<string, string>();
  const ragBlocks = await Promise.all(
    ragDocPaths.map(async (item) => {
      const body = stripFrontmatter(await reader(item.path)).trim();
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

function resolveManualSource(): { kind: LoadedPlayerManual['sourceKind']; location: string } {
  const remote = process.env.PLAYER_MANUAL_BASE_URL?.trim();
  if (remote) return { kind: 'remote', location: remote };
  const overrideDir = process.env.PLAYER_MANUAL_DIR?.trim();
  if (overrideDir) return { kind: 'local_override', location: path.resolve(overrideDir) };
  return { kind: 'builtin', location: BUILTIN_MANUAL_DIR };
}

async function loadRemoteWithFallback(key: string, baseUrl: string): Promise<CacheState> {
  try {
    const { manual, docCache } = await loadFromReader('remote', (rel) =>
      readRemoteText(baseUrl, rel)
    );
    cached = {
      key,
      mtimeMs: null,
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
    const info = await stat(path.join(BUILTIN_MANUAL_DIR, 'manifest.json'));
    const { manual, docCache } = await loadFromReader('builtin', (rel) =>
      readLocalText(BUILTIN_MANUAL_DIR, rel)
    );
    cached = {
      key: `builtin:${BUILTIN_MANUAL_DIR}`,
      mtimeMs: info.mtimeMs,
      expiresAt: Date.now() + 60_000,
      manual,
      docCache,
      assetCache: new Map(),
    };
    return cached;
  }
}

async function loadState(): Promise<CacheState> {
  const source = resolveManualSource();
  const key = `${source.kind}:${source.location}`;
  if (cached && cached.key === key) {
    if (source.kind === 'remote' && Date.now() < cached.expiresAt) return cached;
    if (source.kind !== 'remote') {
      try {
        const info = await stat(path.join(source.location, 'manifest.json'));
        if (cached.mtimeMs === info.mtimeMs) return cached;
      } catch {
        // 外部目录不可达时重新加载
      }
    }
  }
  if (inflightLoad) return inflightLoad;
  inflightLoad = (async () => {
    try {
      if (source.kind === 'remote') return await loadRemoteWithFallback(key, source.location);
      const info = await stat(path.join(source.location, 'manifest.json'));
      const { manual, docCache } = await loadFromReader(source.kind, (rel) =>
        readLocalText(source.location, rel)
      );
      cached = {
        key,
        mtimeMs: info.mtimeMs,
        expiresAt: Number.POSITIVE_INFINITY,
        manual,
        docCache,
        assetCache: new Map(),
      };
      return cached;
    } finally {
      inflightLoad = null;
    }
  })();
  return inflightLoad;
}

function readByActiveSource(manual: LoadedPlayerManual, rel: string): Promise<string> {
  if (manual.sourceKind === 'remote') {
    return readRemoteText(process.env.PLAYER_MANUAL_BASE_URL!.trim(), rel);
  }
  const baseDir =
    manual.sourceKind === 'local_override'
      ? path.resolve(process.env.PLAYER_MANUAL_DIR!.trim())
      : BUILTIN_MANUAL_DIR;
  return readLocalText(baseDir, rel);
}

export function resetPlayerManualCacheForTests(): void {
  cached = null;
  inflightLoad = null;
}

export async function getPlayerManual(): Promise<LoadedPlayerManual> {
  return (await loadState()).manual;
}

export async function getPlayerManualDoc(docPath: string): Promise<PlayerAssistantDocData | null> {
  if (!isSafeRelativePath(docPath)) return null;
  const state = await loadState();
  const title = state.manual.docTitles.get(docPath);
  if (!title) return null;

  let markdown = state.docCache.get(docPath);
  if (markdown === undefined) {
    markdown = stripFrontmatter(await readByActiveSource(state.manual, docPath)).trim();
    state.docCache.set(docPath, markdown);
  }
  return { path: docPath, title, markdown, updated_at: state.manual.tree.updated_at };
}

export async function getPlayerManualAssetSvg(assetPath: string): Promise<string | null> {
  if (!isSafeRelativePath(assetPath)) return null;
  const state = await loadState();
  if (!state.manual.assetPaths.has(assetPath)) return null;

  let svg = state.assetCache.get(assetPath);
  if (svg === undefined) {
    svg = await readByActiveSource(state.manual, assetPath);
    state.assetCache.set(assetPath, svg);
  }
  return svg;
}
