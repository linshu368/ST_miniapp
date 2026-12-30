import { describe, expect, it } from 'vitest';
import type { ModelCatalog, ModelCatalogModel } from '@miniapp/shared';
import { DEFAULT_CATALOG } from '../../platform/model-tiers.js';
import { modelsForCard } from './world-card-models.js';

const base = DEFAULT_CATALOG.tiers[0]!.models[0]!;
const model = (id: string, upstream: string, enabled = true): ModelCatalogModel => ({
  ...base,
  id,
  provider_model_id: upstream,
  openrouter_model_id: upstream,
  enabled,
});
const catalogOf = (light: ModelCatalogModel[], premium: ModelCatalogModel[]): ModelCatalog => ({
  ...DEFAULT_CATALOG,
  default_model_id: light[0]?.id ?? premium[0]!.id,
  tiers: [
    { ...DEFAULT_CATALOG.tiers[0]!, tier: 'light', models: light },
    { ...DEFAULT_CATALOG.tiers[0]!, tier: 'premium', models: premium },
  ],
});
const flash = model('flash', 'deepseek/deepseek-v4-flash');
const pro = model('pro', 'deepseek/deepseek-v4-pro-0813');
const neon = model('neon', 'gemini-helium');
const slow = model('slow', 'google/gemini-4-hydrogen');
const enabled = ({ tiers }: ModelCatalog) =>
  tiers.flatMap((tier) => tier.models.filter((item) => item.enabled).map((item) => item.id));

describe('大世界卡里能用的引擎', () => {
  it('纯文本卡原样不动', () => {
    const catalog = catalogOf([flash], [slow]);
    const result = modelsForCard(catalog, 'simple', 'slow');
    expect(result).toEqual({ catalog, selectedModelId: 'slow', swapped: false });
  });

  it('列表里没有它；选着它的换成同档的 Gemini，别的选择不受影响', () => {
    const catalog = catalogOf([flash], [pro, neon, slow]);
    const result = modelsForCard(catalog, 'advanced', 'slow');
    expect(enabled(result.catalog)).toEqual(['flash', 'pro', 'neon']);
    expect(result).toMatchObject({ selectedModelId: 'neon', swapped: true });
    expect(modelsForCard(catalog, 'advanced', 'pro')).toMatchObject({
      selectedModelId: 'pro',
      swapped: false,
    });
    expect(modelsForCard(catalog, 'advanced', null)).toMatchObject({
      selectedModelId: null,
      swapped: false,
    });
    // 传进来的目录是全站共用的缓存，不能改到它
    expect(enabled(catalog)).toEqual(['flash', 'pro', 'neon', 'slow']);
  });

  it('同档没有 Gemini 就用同档第一个，下架的不算；同档没有别的才跨档', () => {
    const offline = model('offline', 'gemini-helium', false);
    expect(
      modelsForCard(catalogOf([flash], [offline, pro, slow]), 'advanced', 'slow').selectedModelId
    ).toBe('pro');
    expect(modelsForCard(catalogOf([flash], [slow]), 'advanced', 'slow').selectedModelId).toBe(
      'flash'
    );
  });

  it('默认引擎是它时一起换；整个目录只剩它时照常能聊', () => {
    const asDefault = { ...catalogOf([flash], [neon, slow]), default_model_id: 'slow' };
    expect(modelsForCard(asDefault, 'advanced', null).catalog.default_model_id).toBe('neon');
    const only = catalogOf([], [slow]);
    expect(modelsForCard(only, 'advanced', 'slow')).toEqual({
      catalog: only,
      selectedModelId: 'slow',
      swapped: false,
    });
  });
});
