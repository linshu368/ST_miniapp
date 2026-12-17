/**
 * @Author: whc 952987912@qq.com
 * @Date: 2026-09-04 10:01:59
 * @LastEditors: whc 952987912@qq.com
 * @LastEditTime: 2026-09-29 16:42:39
 * @Description:
 * @Copyright (c) 2026 by git config user.name, All Rights Reserved.
 */
import { describe, expect, it } from 'vitest';
import type { ModelCatalog } from '@miniapp/shared';
import { configMetadata } from '@miniapp/admin-client';
import { getModelCatalogChangeSummary } from './modelCatalogDiff';

describe('getModelCatalogChangeSummary', () => {
  it('describes model-facing changes instead of raw JSON paths', () => {
    const before = structuredClone(configMetadata.llm_model_catalog.defaultValue) as ModelCatalog;
    const after = structuredClone(before);
    after.tiers[0]!.models[0]!.enabled = false;
    after.tiers[0]!.models.push({
      id: 'new-model',
      provider: 'openrouter',
      provider_model_id: 'vendor/new-model',
      openrouter_model_id: 'vendor/new-model',
      display_name: 'New Model',
      tagline: '全新体验',
      enabled: true,
      sort_order: 1,
    });
    after.default_model_id = 'new-model';

    expect(getModelCatalogChangeSummary(before, after)).toContain('下架“Gemini Flash Lite”');
    expect(getModelCatalogChangeSummary(before, after)).toContain('新增模型“New Model”');
    expect(getModelCatalogChangeSummary(before, after)).toContain('默认模型改为“New Model”');
  });
});

it('describes operator fallback and wait policy changes in release history', () => {
  const before = structuredClone(configMetadata.llm_model_catalog.defaultValue) as ModelCatalog;
  const after = structuredClone(before);
  after.fallback_model_id = 'vendor/operator-flash';
  after.first_token_deadline_ms = 8000;
  after.fallback_timeout_ms = 2500;
  after.first_token_timeout_rate_target = 0.02;
  after.tiers[0]!.models[0]!.first_token_timeout_ms = 3500;
  const summary = getModelCatalogChangeSummary(before, after);
  expect(summary).toContain('兜底模型改为 vendor/operator-flash');
  expect(summary).toContain('全局首 token 上限改为 8 秒');
  expect(summary).toContain('超时率目标改为 2%');
  expect(summary).toContain('兜底预留时间改为 2.5 秒');
  expect(summary).toContain('启动兜底阈值改为 3.5 秒');
});

it('说明哪个模型改成默认关深度思考', () => {
  const before = structuredClone(configMetadata.llm_model_catalog.defaultValue) as ModelCatalog;
  const after = structuredClone(before);
  after.tiers[0]!.models[0]!.thinking_default_off = true;
  expect(getModelCatalogChangeSummary(before, after)).toContain('深度思考默认改为关');
  expect(getModelCatalogChangeSummary(after, before)).toContain('深度思考默认改为开');
});
