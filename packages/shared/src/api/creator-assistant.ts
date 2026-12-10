import { z } from 'zod';
import {
  CREATOR_MAX_SOURCE_CHARS,
  CharacterDraftSchema,
  CreatorReviewStatusSchema,
  CreatorVisibilitySchema,
} from './creator-characters.js';

/** 写卡助手（角色卡创作手册 + 问答）共享契约。 */

export const CREATOR_ASSISTANT_DEFAULT_WELCOME =
  '嗨～我是写卡助手！关于怎么写角色卡（背景、破甲预设、开场白、状态栏、文件导入）、免费试聊与发布管理，以及创作者权益（40% 星尘奖励、公开卡 6 折、数据看板），都可以直接问我哦～想自己看完整图文指南，点上面展开《角色卡创作手册》就行！';

export const CreatorAssistantManualChildSchema = z
  .object({
    id: z.string().min(1).max(120),
    title: z.string().min(1).max(200),
    path: z.string().min(1).max(200),
    rag_include: z.boolean().optional(),
  })
  .strict();
export type CreatorAssistantManualChild = z.infer<typeof CreatorAssistantManualChildSchema>;

export const CreatorAssistantManualModuleSchema = z
  .object({
    id: z.string().min(1).max(120),
    title: z.string().min(1).max(200),
    path: z.string().min(1).max(200),
    children: z.array(CreatorAssistantManualChildSchema),
  })
  .strict();
export type CreatorAssistantManualModule = z.infer<typeof CreatorAssistantManualModuleSchema>;

export const CreatorAssistantManualTreeDataSchema = z
  .object({
    doc_id: z.string().min(1).max(100),
    title: z.string().min(1).max(200),
    updated_at: z.string().min(1).max(40),
    assistant_name: z.string().min(1).max(60),
    welcome_message: z.string().min(1).max(1000),
    escalation_notice: z.string().min(1).max(400),
    entry: z
      .object({
        id: z.string().min(1).max(120),
        title: z.string().min(1).max(200),
        path: z.string().min(1).max(200),
      })
      .strict(),
    modules: z.array(CreatorAssistantManualModuleSchema),
  })
  .strict();
export type CreatorAssistantManualTreeData = z.infer<typeof CreatorAssistantManualTreeDataSchema>;

export const CreatorAssistantDocDataSchema = z
  .object({
    path: z.string().min(1).max(200),
    title: z.string().min(1).max(200),
    markdown: z.string(),
    updated_at: z.string().min(1).max(40),
  })
  .strict();
export type CreatorAssistantDocData = z.infer<typeof CreatorAssistantDocDataSchema>;

export const CreatorAssistantPageKindSchema = z.enum([
  'creation_hub',
  'editor_new',
  'editor_edit',
  'test_chat',
  'analytics',
  'wishes',
  'cover_studio',
]);
export type CreatorAssistantPageKind = z.infer<typeof CreatorAssistantPageKindSchema>;

export const CreatorAssistantPageContextSchema = z
  .object({
    page: CreatorAssistantPageKindSchema,
    pathname: z.string().min(1).max(240),
    cardState: z.enum(['unsaved_draft', 'draft', 'ready']).optional(),
    visibility: CreatorVisibilitySchema.optional(),
    reviewStatus: CreatorReviewStatusSchema.optional(),
    hasCover: z.boolean().optional(),
    missingFields: z.array(z.string().max(40)).max(20).optional(),
    statusBarIssues: z.array(z.string().max(300)).max(30).optional(),
    draft: CharacterDraftSchema.optional(),
    roundsUsed: z.number().int().min(0).max(50).optional(),
    maxRounds: z.number().int().min(1).max(50).optional(),
    hasUnsavedChanges: z.boolean().optional(),
    workCount: z.number().int().min(0).max(10000).optional(),
  })
  .strict();
export type CreatorAssistantPageContext = z.infer<typeof CreatorAssistantPageContextSchema>;

export const CreatorAssistantChatMessageSchema = z
  .object({
    role: z.enum(['user', 'assistant']),
    content: z.string().trim().min(1).max(8000),
  })
  .strict();
export type CreatorAssistantChatMessage = z.infer<typeof CreatorAssistantChatMessageSchema>;

export const CreatorAssistantChatRequestSchema = z
  .object({
    messages: z.array(CreatorAssistantChatMessageSchema).min(1).max(20),
    pageContext: CreatorAssistantPageContextSchema.optional(),
  })
  .strict()
  .superRefine((input, ctx) => {
    const last = input.messages[input.messages.length - 1];
    if (!last || last.role !== 'user') {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['messages'],
        message: '请先输入你想问的问题',
      });
    }
    if (input.pageContext?.draft) {
      const d = input.pageContext.draft;
      const total = [
        d.name,
        d.description,
        d.opening,
        d.background,
        d.preset,
        ...d.backgroundFiles.map((f) => f.content),
        ...d.presetFiles.map((f) => f.content),
      ].reduce((acc, s) => acc + s.length, 0);
      if (total > CREATOR_MAX_SOURCE_CHARS) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['pageContext', 'draft'],
          message: '当前角色资料超过15万字上限，请先精简后再同步给助手',
        });
      }
    }
  });
export type CreatorAssistantChatRequest = z.infer<typeof CreatorAssistantChatRequestSchema>;

export const CreatorAssistantChatEventSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('delta'), text: z.string() }),
  z.object({ type: z.literal('reset') }),
  z.object({ type: z.literal('done') }),
  z.object({ type: z.literal('error'), message: z.string() }),
]);
export type CreatorAssistantChatEvent = z.infer<typeof CreatorAssistantChatEventSchema>;
