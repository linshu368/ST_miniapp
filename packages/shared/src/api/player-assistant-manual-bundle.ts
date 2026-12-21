import { z } from 'zod';

/**
 * AI玩法助手《秘境玩家游玩手册》托管配置热发布包契约。
 * 由 `pnpm admin player-manual publish` 打包写入 `app_core.runtime_config`（key: `player_assistant_manual_bundle`），
 * 后端 `manual-store.ts` 按短缓存热读取，未发布或读库异常时兜底回退代码内置版本。
 */
export const PLAYER_ASSISTANT_MANUAL_BUNDLE_KEY = 'player_assistant_manual_bundle' as const;
export const CREATOR_ASSISTANT_MANUAL_BUNDLE_KEY = 'creator_assistant_manual_bundle' as const;

export const PLAYER_ASSISTANT_MANUAL_BUNDLE_MAX_FILES = 200;
export const PLAYER_ASSISTANT_MANUAL_BUNDLE_MAX_BYTES = 1_500_000;

export function isSafePlayerManualRelativePath(rel: string): boolean {
  if (!rel || rel.length > 240) return false;
  if (rel.startsWith('/') || rel.startsWith('\\') || rel.includes('\\') || rel.includes('\0')) {
    return false;
  }
  const segments = rel.split('/');
  if (segments.some((seg) => !seg || seg === '.' || seg === '..')) return false;
  return true;
}

const ManifestEntrySchema = z.object({
  id: z.string().trim().min(1).max(80),
  title: z.string().trim().min(1).max(160),
  path: z.string().trim().min(1).max(240),
});

const ManifestModuleChildSchema = ManifestEntrySchema.extend({
  rag_include: z.boolean().optional(),
});

const ManifestModuleSchema = ManifestEntrySchema.extend({
  rag_include: z.boolean().optional(),
  children: z.array(ManifestModuleChildSchema),
});

export const PlayerAssistantManualManifestSchema = z.object({
  doc_id: z.string().trim().min(1).max(80),
  title: z.string().trim().min(1).max(160),
  updated_at: z.string().trim().min(1).max(64),
  assistant_policy: z
    .object({
      name: z.string().trim().min(1).max(80).optional(),
      welcome_message: z.string().trim().min(1).max(600).optional(),
      escalation_notice: z.string().trim().min(1).max(600).optional(),
      system_prompt_path: z.string().trim().min(1).max(240).optional(),
    })
    .optional(),
  entry: ManifestEntrySchema,
  assets: z.array(ManifestEntrySchema),
  modules: z.array(ManifestModuleSchema).min(1),
});
export type PlayerAssistantManualManifest = z.infer<typeof PlayerAssistantManualManifestSchema>;

function utf8ByteLength(text: string): number {
  return new TextEncoder().encode(text).length;
}

function validateManifestReferences(
  manifest: PlayerAssistantManualManifest,
  files: Record<string, string>,
  ctx: z.RefinementCtx
): void {
  const promptPath =
    manifest.assistant_policy?.system_prompt_path?.trim() || 'assistant-system-prompt.md';
  const requiredDocs = new Set<string>([manifest.entry.path, promptPath]);
  for (const mod of manifest.modules) {
    requiredDocs.add(mod.path);
    for (const child of mod.children) requiredDocs.add(child.path);
  }
  for (const docPath of requiredDocs) {
    if (!isSafePlayerManualRelativePath(docPath)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['files', docPath],
        message: '非法文档路径',
      });
      continue;
    }
    const content = files[docPath];
    if (typeof content !== 'string' || !content.trim()) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['files', docPath],
        message: `manifest.json 引用的文档缺失或为空：${docPath}`,
      });
    }
  }
  for (const asset of manifest.assets) {
    if (!isSafePlayerManualRelativePath(asset.path) || !asset.path.endsWith('.svg')) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['files', asset.path],
        message: `非法 SVG 资源路径：${asset.path}`,
      });
      continue;
    }
    const content = files[asset.path];
    if (typeof content !== 'string' || !content.trim().startsWith('<svg')) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['files', asset.path],
        message: `manifest.json 引用的 SVG 资源缺失或格式无效：${asset.path}`,
      });
    }
  }
}

export const PlayerAssistantManualBundleSchema = z
  .object({
    schema_version: z.literal(1),
    updated_at: z.string().trim().min(1).max(64),
    files: z.record(z.string(), z.string()),
  })
  .strict()
  .superRefine((bundle, ctx) => {
    const entries = Object.entries(bundle.files);
    if (entries.length < 2 || entries.length > PLAYER_ASSISTANT_MANUAL_BUNDLE_MAX_FILES) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['files'],
        message: `文件数量须在 2～${PLAYER_ASSISTANT_MANUAL_BUNDLE_MAX_FILES} 之间`,
      });
      return;
    }

    let totalBytes = 0;
    for (const [rel, content] of entries) {
      if (!isSafePlayerManualRelativePath(rel)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['files', rel],
          message: `存在非法相对路径：${rel}`,
        });
      }
      totalBytes += utf8ByteLength(rel) + utf8ByteLength(content);
    }
    if (totalBytes > PLAYER_ASSISTANT_MANUAL_BUNDLE_MAX_BYTES) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['files'],
        message: `手册包总大小超过上限（${PLAYER_ASSISTANT_MANUAL_BUNDLE_MAX_BYTES} 字节）`,
      });
      return;
    }

    const rawManifest = bundle.files['manifest.json'];
    if (typeof rawManifest !== 'string' || !rawManifest.trim()) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['files', 'manifest.json'],
        message: '缺少 manifest.json',
      });
      return;
    }

    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(rawManifest);
    } catch {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['files', 'manifest.json'],
        message: 'manifest.json 不是合法 JSON',
      });
      return;
    }

    const manifestResult = PlayerAssistantManualManifestSchema.safeParse(parsedJson);
    if (!manifestResult.success) {
      for (const issue of manifestResult.error.issues) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['files', 'manifest.json', ...issue.path],
          message: issue.message,
        });
      }
      return;
    }

    validateManifestReferences(manifestResult.data, bundle.files, ctx);
  });

export type PlayerAssistantManualBundle = z.infer<typeof PlayerAssistantManualBundleSchema>;
export const CreatorAssistantManualBundleSchema = PlayerAssistantManualBundleSchema;
export type CreatorAssistantManualBundle = PlayerAssistantManualBundle;

export const DEFAULT_PLAYER_ASSISTANT_MANUAL_BUNDLE: PlayerAssistantManualBundle = {
  schema_version: 1,
  updated_at: '2026-12-21',
  files: {
    'manifest.json': JSON.stringify(
      {
        doc_id: 'player-manual',
        title: '秘境玩家游玩手册',
        updated_at: '2026-12-21',
        assistant_policy: {
          name: 'AI玩法助手',
          system_prompt_path: 'assistant-system-prompt.md',
        },
        entry: { id: 'overview', title: '秘境玩家游玩手册 · 总览', path: 'README.md' },
        assets: [],
        modules: [{ id: 'overview-mod', title: '总览', path: 'README.md', children: [] }],
      },
      null,
      2
    ),
    'README.md': '# 秘境玩家游玩手册\n\n未发布托管手册包时默认回退代码内置版本。',
    'assistant-system-prompt.md': '```text\n你是秘境官方 AI玩法助手。\n```',
  },
};

export const DEFAULT_CREATOR_ASSISTANT_MANUAL_BUNDLE: CreatorAssistantManualBundle = {
  schema_version: 1,
  updated_at: '2026-12-21',
  files: {
    'manifest.json': JSON.stringify(
      {
        doc_id: 'creator-manual',
        title: '秘境角色卡创作手册',
        updated_at: '2026-12-21',
        assistant_policy: {
          name: '写卡助手',
          system_prompt_path: 'assistant-system-prompt.md',
        },
        entry: { id: 'overview', title: '秘境角色卡创作手册 · 总览', path: 'README.md' },
        assets: [],
        modules: [{ id: 'overview-mod', title: '总览', path: 'README.md', children: [] }],
      },
      null,
      2
    ),
    'README.md': '# 秘境角色卡创作手册\n\n未发布托管手册包时默认回退代码内置版本。',
    'assistant-system-prompt.md': '```text\n你是秘境官方写卡助手。\n```',
  },
};
