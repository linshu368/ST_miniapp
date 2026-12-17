import { ModelCatalogSchema, type ModelCatalog } from '@miniapp/shared';

function modelMap(catalog: ModelCatalog) {
  return new Map(
    catalog.tiers.flatMap((tier) =>
      tier.models.map(
        (model) => [model.id, { ...model, tier: tier.tier, tierLabel: tier.label }] as const
      )
    )
  );
}

export function getModelCatalogChangeSummary(before: unknown, after: unknown): string | null {
  const previous = ModelCatalogSchema.safeParse(before);
  const next = ModelCatalogSchema.safeParse(after);
  if (!previous.success || !next.success) return null;

  const beforeModels = modelMap(previous.data);
  const afterModels = modelMap(next.data);
  const changes: string[] = [];
  if (
    JSON.stringify(previous.data.fallback_provider_routes) !==
    JSON.stringify(next.data.fallback_provider_routes)
  )
    changes.push('兜底型号的优先供应商已调整（固定首字延迟优先）');
  if (previous.data.fallback_timeout_ms !== next.data.fallback_timeout_ms)
    changes.push(`兜底预留时间改为 ${next.data.fallback_timeout_ms / 1000} 秒`);
  if (previous.data.fallback_model_id !== next.data.fallback_model_id)
    changes.push(`兜底模型改为 ${next.data.fallback_model_id}`);
  if (previous.data.first_token_deadline_ms !== next.data.first_token_deadline_ms)
    changes.push(`全局首 token 上限改为 ${next.data.first_token_deadline_ms / 1000} 秒`);
  if (previous.data.first_token_timeout_rate_target !== next.data.first_token_timeout_rate_target)
    changes.push(`超时率目标改为 ${next.data.first_token_timeout_rate_target * 100}%`);

  for (const [id, model] of afterModels) {
    const oldModel = beforeModels.get(id);
    if (!oldModel) {
      changes.push(`新增模型“${model.display_name}”`);
      continue;
    }
    if (oldModel.first_token_timeout_ms !== model.first_token_timeout_ms)
      changes.push(
        `“${model.display_name}”启动兜底阈值改为 ${(model.first_token_timeout_ms ?? 4000) / 1000} 秒`
      );
    if (oldModel.first_token_deadline_ms !== model.first_token_deadline_ms)
      changes.push(
        `“${model.display_name}”首 token 上限改为 ${model.first_token_deadline_ms ? `${model.first_token_deadline_ms / 1000} 秒` : '跟随全局'}`
      );
    if (Boolean(oldModel.thinking_default_off) !== Boolean(model.thinking_default_off))
      changes.push(
        `“${model.display_name}”深度思考默认改为${model.thinking_default_off ? '关' : '开'}`
      );
    if (oldModel.enabled !== model.enabled) {
      changes.push(`${model.enabled ? '上架' : '下架'}“${model.display_name}”`);
    }
    if (oldModel.openrouter_model_id !== model.openrouter_model_id) {
      changes.push(`更新“${model.display_name}”的 OpenRouter 映射`);
    }
    if (
      oldModel.display_name !== model.display_name ||
      oldModel.tagline !== model.tagline ||
      oldModel.tier !== model.tier ||
      oldModel.sort_order !== model.sort_order
    ) {
      changes.push(`更新“${model.display_name}”展示信息`);
    }
  }

  for (const [id, model] of beforeModels) {
    if (!afterModels.has(id)) changes.push(`删除模型“${model.display_name}”`);
  }

  if (previous.data.default_model_id !== next.data.default_model_id) {
    const defaultModel = afterModels.get(next.data.default_model_id);
    changes.push(`默认模型改为“${defaultModel?.display_name ?? next.data.default_model_id}”`);
  }

  if (changes.length === 0) return '模型目录内容未变化';
  return `${changes.length} 项：${changes.slice(0, 5).join('；')}${changes.length > 5 ? '…' : ''}`;
}
