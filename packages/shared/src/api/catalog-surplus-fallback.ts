/**
 * 单个付费模型自己的 Surplus 兜底（模型目录 models[].surplus_fallback；不配 = 目录全局的 OpenRouter 兜底）。
 * 字段沿用畅聊专用兜底，但存在模型自己身上、不读畅聊那份：付费和畅聊以后要能分开调。
 * 屏蔽名单也自带一份，因为付费「模型供应商路由」里同名模型的规则（底线、屏蔽）不作用于兜底。
 * 首字兜底与出字后重写都走它；不下发给前端（公开目录已去掉），只有 CLI / 草稿能写。
 */
import { z } from 'zod';
import { FreeZoneFallbackSchema } from './free-zone.js';

export const CatalogSurplusFallbackSchema = FreeZoneFallbackSchema.extend({
  blocked_providers: z.array(z.string().trim().min(1).max(64)).max(20).default([]),
});
export type CatalogSurplusFallback = z.infer<typeof CatalogSurplusFallbackSchema>;
