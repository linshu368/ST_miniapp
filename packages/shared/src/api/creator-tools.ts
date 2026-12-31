import { z } from 'zod';
import { CharacterDraftSchema } from './creator-characters.js';

export const CreatorCoverRequestSchema = z.discriminatedUnion('source', [
  z
    .object({
      id: z.string().uuid(),
      source: z.literal('upload'),
      image_base64: z.string().min(1).max(28_000_000),
      mime_type: z.enum(['image/png', 'image/jpeg', 'image/webp']),
    })
    .strict(),
  z
    .object({
      id: z.string().uuid(),
      source: z.literal('artifact'),
      artifact_id: z.string().uuid(),
    })
    .strict(),
]);
export type CreatorCoverRequest = z.infer<typeof CreatorCoverRequestSchema>;
export const CreatorCoverAssetSchema = z.object({
  id: z.string().uuid(),
  image_url: z.string().url(),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
});
export type CreatorCoverAsset = z.infer<typeof CreatorCoverAssetSchema>;
export interface CreatorCoverData {
  asset: CreatorCoverAsset;
}

export const CreatorPolishTargetSchema = z.enum(['opening', 'background']);
export type CreatorPolishTarget = z.infer<typeof CreatorPolishTargetSchema>;
export const CREATOR_POLISH_LABELS = { opening: '开场白', background: '背景' } as const;
export const CreatorPolishRequestSchema = z
  .object({ target: CreatorPolishTargetSchema, draft: CharacterDraftSchema })
  .strict()
  .superRefine(({ draft }, ctx) => {
    if (
      ![
        draft.name,
        draft.description,
        draft.opening,
        draft.background,
        draft.preset,
        ...draft.backgroundFiles.map((file) => file.content),
        ...draft.presetFiles.map((file) => file.content),
      ].some((text) => text.trim())
    ) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: '先写几句想法，再让 AI 帮你完善。' });
    }
    if (JSON.stringify(draft).length > 200_000)
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: '当前资料太长，请精简到20万字以内再润色。',
      });
  });
export type CreatorPolishRequest = z.infer<typeof CreatorPolishRequestSchema>;
/**
 * 前端能显示思考时在请求地址上带 `?thinking=1`，后端才发 thinking 事件。用查询参数而不是 body 字段或请求头：
 * body 是 strict 的、请求头要过 CORS 白名单，旧后端都会拒；查询参数旧后端直接忽略，前后端谁先部署都兼容。
 */
export const CREATOR_POLISH_THINKING_QUERY = 'thinking';
/**
 * 背景润色首发分桶实验（12-23 起 gemini-4-hydrogen 对 gemini-helium 1:1；之前是 grok-4.20 对 argon、对 hydrogen）：后端在响应头里给出本次的桶，前端润色测量带上。
 * grok 留着：停实验后背景回到 grok，仍按这个桶名发。
 * 用响应头而不是新事件：旧前端的事件解析不认识新 type 会报错，响应头会被直接忽略。开场白不分桶、不发这个头。
 */
export const CREATOR_POLISH_BUCKET_HEADER = 'X-Creator-Polish-Bucket';
export const CREATOR_POLISH_BUCKETS = ['grok', 'hydrogen', 'helium'] as const;
export type CreatorPolishBucket = (typeof CREATOR_POLISH_BUCKETS)[number];
export const CreatorPolishEventSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('delta'), text: z.string() }),
  /** 首发模型的思考摘要（增量）：只让用户知道润色已在工作，不属于润色结果，正文开始后不再发 */
  z.object({ type: z.literal('thinking'), text: z.string() }),
  /** 首发写到一半出问题、改由兜底从头重写：清空已收到的文字（连同思考） */
  z.object({ type: z.literal('reset') }),
  z.object({ type: z.literal('done') }),
  z.object({ type: z.literal('error'), message: z.string() }),
]);
export type CreatorPolishEvent = z.infer<typeof CreatorPolishEventSchema>;

/**
 * Only internal editor routes may receive a generated cover. No arbitrary redirect URLs.
 * 续章分享抽屉也能「生成」封面：回到原来的聊天页（带 session 和 share=continuation）。
 */
/** 高级卡的三个图位；生图页带回来时用 slot 说明填到哪一个。 */
export const ADVANCED_IMAGE_SLOTS = ['cover', 'background_desktop', 'background_mobile'] as const;
export type AdvancedImageSlot = (typeof ADVANCED_IMAGE_SLOTS)[number];
export function advancedImageSlot(value: string | null | undefined): AdvancedImageSlot | null {
  return ADVANCED_IMAGE_SLOTS.find((slot) => slot === value) ?? null;
}

export function parseCreatorCoverReturn(value: string | null | undefined): string | null {
  if (!value || value.length > 240) return null;
  if (!/^\/(creation\/(characters|advanced|mods)|chat)\//.test(value)) return null;
  try {
    const url = new URL(value, 'https://creator.invalid');
    if (url.origin !== 'https://creator.invalid' || url.hash) return null;
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    if (
      url.pathname === '/creation/characters/new' &&
      uuid.test(url.searchParams.get('draft') ?? '') &&
      [...url.searchParams.keys()].every((key) => key === 'draft')
    )
      return url.pathname + url.search;
    if (
      /^\/creation\/characters\/[0-9a-f-]{36}\/edit$/.test(url.pathname) &&
      uuid.test(url.pathname.split('/')[3] ?? '') &&
      !url.search
    )
      return url.pathname;
    if (
      /^\/creation\/advanced\/[0-9a-f-]{36}$/.test(url.pathname) &&
      uuid.test(url.pathname.split('/')[3] ?? '') &&
      advancedImageSlot(url.searchParams.get('slot')) &&
      [...url.searchParams.keys()].every((key) => key === 'slot')
    )
      return url.pathname + url.search;
    if (
      /^\/creation\/mods\/[0-9a-f-]{36}$/.test(url.pathname) &&
      uuid.test(url.pathname.split('/')[3] ?? '') &&
      advancedImageSlot(url.searchParams.get('slot')) &&
      [...url.searchParams].every(
        ([key, param]) =>
          key === 'slot' ||
          ((key === 'session' || key === 'character') && uuid.test(param)) ||
          (key === 'only' && param === '1')
      )
    )
      return url.pathname + url.search;
    if (
      /^\/chat\/[0-9a-f-]{36}$/.test(url.pathname) &&
      uuid.test(url.pathname.split('/')[2] ?? '') &&
      uuid.test(url.searchParams.get('session') ?? '') &&
      url.searchParams.get('share') === 'continuation' &&
      [...url.searchParams.keys()].every((key) => key === 'session' || key === 'share')
    )
      return url.pathname + url.search;
  } catch {
    /* Invalid paths never leave the existing studio. */
  }
  return null;
}
