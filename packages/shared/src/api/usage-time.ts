import { z } from 'zod';

/**
 * 各板块的前台有效使用时长：前端每分钟把按板块累计的整秒数报给 POST /api/telemetry/usage-time，
 * 后端按「用户 × 2 小时格 × 板块」累加进 ops.usage_time_observations，Grafana 经 analytics.usage_time_buckets 看。
 * 板块 id 写进库里；改中文名只改视图，不改 id。
 */
export const USAGE_AREAS = [
  'chat',
  'chat_list',
  'lobby',
  'wishes',
  'novel_read',
  'novel_store',
  'image',
  'creation',
  'recharge',
  'profile',
  'other',
] as const;
export const UsageAreaSchema = z.enum(USAGE_AREAS);
export type UsageArea = z.infer<typeof UsageAreaSchema>;

/** 前端每次上报每个板块的上限；正常一分钟一报，最多约 60 秒，放宽到 900 秒容纳后台恢复前积攒的量。 */
export const USAGE_TIME_MAX_SECONDS_PER_ITEM = 900;
export const USAGE_TIME_UPLOAD_TIMEOUT_MS = 5_000;
export const USAGE_TIME_BODY_LIMIT = 2 * 1024;

export const UsageTimeReportSchema = z
  .object({
    items: z
      .array(
        z
          .object({
            area: UsageAreaSchema,
            seconds: z.number().int().min(1).max(USAGE_TIME_MAX_SECONDS_PER_ITEM),
          })
          .strict()
      )
      .min(1)
      .max(USAGE_AREAS.length),
  })
  .strict()
  .superRefine((value, ctx) => {
    const areas = value.items.map((item) => item.area);
    if (new Set(areas).size !== areas.length) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['items'], message: '板块不能重复' });
    }
  });
export type UsageTimeReport = z.infer<typeof UsageTimeReportSchema>;

export const PostUsageTimeDataSchema = z.object({ accepted: z.literal(true) }).strict();
export type PostUsageTimeData = z.infer<typeof PostUsageTimeDataSchema>;
