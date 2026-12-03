import { z } from 'zod';
import { ProviderSlugSchema } from './provider-routing.js';

/** 兜底型号 → 优先供应商。从 model-catalog.ts 拆出（该文件逼近 500 行预算），对外仍由 model-catalog 重新导出。 */
export const FallbackProviderRoutesSchema = z
  .array(
    z.object({
      model_id: z
        .string()
        .trim()
        .min(3)
        .max(200)
        .regex(/^[^\s/]+\/[^\s/]+$/),
      preferred_providers: z
        .tuple([ProviderSlugSchema, ProviderSlugSchema])
        .refine(
          ([first, second]) => first.toLowerCase() !== second.toLowerCase(),
          '请选择两个不同的优先供应商'
        ),
    })
  )
  .max(100)
  .refine(
    (routes) => new Set(routes.map((route) => route.model_id.toLowerCase())).size === routes.length,
    '同一兜底型号只能配置一组优先供应商'
  );
