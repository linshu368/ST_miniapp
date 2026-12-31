import type { CardFormat, ModelCatalog, ModelCatalogModel } from '@miniapp/shared';

/**
 * 大世界卡里不给用的引擎：gemini-4-hydrogen 关不掉思考，世界书多的卡实测要先想几十秒、
 * 8 轮里 2 轮写不出正文（2026-12-30 用户定）。纯文本卡照常能选。
 */
const hiddenOnWorldCards = (model: ModelCatalogModel) =>
  /^(google\/)?gemini-4-hydrogen/.test(model.provider_model_id.toLowerCase());

/**
 * 这张卡能用的引擎目录，和玩家已选的引擎在这张卡里实际用哪个。
 *
 * 玩家只有一份全局的引擎选择，所以在大世界卡里换掉的只管这张卡、不能写回：
 * 写回的话，他在纯文本卡里选好的引擎也会被改掉。swapped = 换过，调用方据此跳过写回。
 */
export function modelsForCard(
  catalog: ModelCatalog,
  cardFormat: CardFormat,
  selectedModelId: string | null
): { catalog: ModelCatalog; selectedModelId: string | null; swapped: boolean } {
  const unchanged = { catalog, selectedModelId, swapped: false };
  if (cardFormat !== 'advanced') return unchanged;
  const tiers = catalog.tiers.map((tier) => ({
    ...tier,
    models: tier.models.map((model) =>
      hiddenOnWorldCards(model) ? { ...model, enabled: false } : model
    ),
  }));
  const usable = tiers.flatMap((tier) => tier.models).filter((model) => model.enabled);
  // 只剩这一个引擎时照常用，慢也比不能聊好
  if (!usable.length) return unchanged;

  /** 同档换，扣费不变；优先同系列的 Gemini。同档没有别的才用目录里第一个。 */
  const replace = (modelId: string) => {
    const tier = tiers.find(({ models }) =>
      models.some((model) => model.id === modelId && hiddenOnWorldCards(model))
    );
    if (!tier) return modelId;
    const same = tier.models.filter((model) => model.enabled);
    return (
      same.find((model) => model.provider_model_id.toLowerCase().includes('gemini')) ??
      same[0] ??
      usable[0]!
    ).id;
  };
  const next = selectedModelId === null ? null : replace(selectedModelId);
  return {
    catalog: { ...catalog, tiers, default_model_id: replace(catalog.default_model_id) },
    selectedModelId: next,
    swapped: next !== selectedModelId,
  };
}
