import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FreeZoneConfigSchema, ModelCatalogSchema, type ModelCatalog } from '@miniapp/shared';
import type { LlmPricingConfig } from '../../platform/model-tiers.js';

const mocks = vi.hoisted(() => ({
  config: vi.fn(),
  catalog: vi.fn(),
  states: vi.fn(),
}));
vi.mock('./config.js', () => ({ fetchFreeZoneConfig: mocks.config }));
vi.mock('../../platform/model-tiers.js', () => ({ fetchModelCatalogSnapshot: mocks.catalog }));
vi.mock('./repository.js', () => ({ loadFreeZoneStates: mocks.states }));

import { buildFreeZoneResolvedModel } from './resolved-model.js';
import {
  findCandidate,
  getFreeZoneSnapshot,
  invalidateFreeZoneSnapshot,
  type FreeZoneSnapshot,
} from './snapshot.js';

const tierModel = {
  id: 'ds-1017',
  provider: 'openrouter',
  provider_model_id: 'deepseek/deepseek-v4.1-flash-1017',
  openrouter_model_id: 'deepseek/deepseek-v4.1-flash-1017',
  display_name: 'DeepSeek',
  tagline: '稳',
  enabled: true,
  sort_order: 0,
};

function catalogWith(freeZoneModels: unknown[]): ModelCatalog {
  return ModelCatalogSchema.parse({
    default_model_id: 'ds-1017',
    first_token_deadline_ms: 9000,
    tiers: [
      {
        tier: 'light',
        label: '轻量',
        color: '#4ade80',
        cost_hint: '15',
        sort_order: 0,
        models: [tierModel],
      },
    ],
    free_zone_models: freeZoneModels,
  });
}

const veniceModel = {
  id: 'free-venice-glm',
  provider: 'venice',
  provider_model_id: 'zai-org-glm-5',
  display_name: 'GLM 5',
  family: 'glm',
  benchmark_tier: 'standard',
  first_token_timeout_ms: 5000,
};
const routerModel = {
  id: 'free-or-qwen',
  provider: 'openrouter',
  provider_model_id: 'qwen/qwen3.6-plus',
  display_name: 'Qwen',
  family: 'qwen',
  benchmark_tier: 'premium',
};

describe('catalog free_zone_models schema', () => {
  it('defaults to an empty section and fills field defaults', () => {
    expect(catalogWith([]).free_zone_models).toEqual([]);
    const [model] = catalogWith([routerModel]).free_zone_models ?? [];
    expect(model).toMatchObject({ tagline: '', enabled: true, first_token_timeout_ms: 4000 });
  });

  it.each([
    ['an id without free-', { ...routerModel, id: 'qwen' }, 'free-'],
    ['a malformed OpenRouter id', { ...routerModel, provider_model_id: 'qwen' }, 'vendor/model'],
    ['a fallback wait over the deadline', { ...veniceModel, first_token_timeout_ms: 9000 }, '短于'],
  ])('rejects %s', (_, model, message) => {
    expect(() => catalogWith([model])).toThrow(message);
  });

  it('accepts a Surplus model and keeps its paid-tier timing fields', () => {
    const [model] = catalogWith([surplusModel]).free_zone_models ?? [];
    expect(model).toMatchObject({ provider: 'surplus', first_token_timeout_ms: 4000 });
  });

  it('只允许中转类供应商指定第二把 key', () => {
    const apipaths = {
      ...routerModel,
      provider: 'apipaths',
      provider_model_id: 'gemini-3.7-flash',
      key_slot: 'secondary',
    };
    expect(catalogWith([apipaths]).free_zone_models?.[0]?.key_slot).toBe('secondary');
    expect(() => catalogWith([{ ...routerModel, key_slot: 'secondary' }])).toThrow();
  });

  it('rejects duplicate ids and duplicate upstream models', () => {
    expect(() => catalogWith([routerModel, { ...routerModel, provider_model_id: 'a/b' }])).toThrow(
      'id 重复'
    );
    expect(() => catalogWith([routerModel, { ...routerModel, id: 'free-other' }])).toThrow(
      '只能加一次'
    );
  });
});

const surplusModel = {
  id: 'free-surplus-glm-5',
  provider: 'surplus',
  provider_model_id: 'glm-5',
  display_name: 'GLM 5',
  family: 'glm',
  benchmark_tier: 'standard',
};

const zoneConfig = FreeZoneConfigSchema.parse({
  enabled: true,
  period: { starts_at: '2026-11-11T00:00:00+08:00', ends_at: '2026-11-30T00:00:00+08:00' },
  candidates: [
    {
      id: 'free-gemini-3-8-flash',
      surplus_model: 'gemini-3.8-flash',
      display_name: 'Gemini 3.8 Flash',
      family: 'gemini',
      benchmark_tier: 'standard',
    },
  ],
});

describe('free zone snapshot with catalog models', () => {
  beforeEach(() => {
    invalidateFreeZoneSnapshot();
    mocks.config.mockResolvedValue(zoneConfig);
    mocks.states.mockResolvedValue(
      new Map([['free-gemini-3-8-flash', { status: 'listed', providers: ['google'] }]])
    );
  });

  it('lists Surplus models first, then enabled catalog models, skipping clashing ids', async () => {
    mocks.catalog.mockResolvedValue({
      version: 7,
      catalog: catalogWith([
        routerModel,
        { ...veniceModel, enabled: false },
        { ...veniceModel, id: 'free-gemini-3-8-flash', provider_model_id: 'other' },
      ]),
    });
    const snapshot = await getFreeZoneSnapshot();
    expect(snapshot?.listed.map((item) => [item.source, item.candidate.id])).toEqual([
      ['surplus', 'free-gemini-3-8-flash'],
      ['catalog', 'free-or-qwen'],
    ]);
    // 停用的不在架，但下架后找同系列替换时仍认得它
    expect(findCandidate(snapshot, 'free-venice-glm')?.family).toBe('glm');
  });

  it('shows catalog models even with an empty Surplus pool', async () => {
    mocks.config.mockResolvedValue({ ...zoneConfig, candidates: [] });
    mocks.catalog.mockResolvedValue({ version: 7, catalog: catalogWith([veniceModel]) });
    const snapshot = await getFreeZoneSnapshot();
    expect(snapshot?.listed.map((item) => item.candidate.id)).toEqual(['free-venice-glm']);
  });
});

describe('buildFreeZoneResolvedModel for a catalog model', () => {
  it('takes the paid-catalog path: one primary plus fallback, billed as free zone', () => {
    const catalog = catalogWith([veniceModel]);
    const candidate = catalog.free_zone_models![0]!;
    const zone: FreeZoneSnapshot = {
      config: zoneConfig,
      listed: [{ source: 'catalog', candidate }],
      catalogModels: [candidate],
    };
    const model = buildFreeZoneResolvedModel({
      listed: zone.listed[0]!,
      zone,
      catalogSnapshot: { catalog, version: 7 },
      pricing: {
        fixedDeduction: { light: 15, standard: 33, premium: 55 },
      } as LlmPricingConfig,
      entitlement: { active: false, validUntil: null },
    });
    expect(model).toMatchObject({
      modelId: 'free-venice-glm',
      provider: 'venice',
      providerModelId: 'zai-org-glm-5',
      billingContext: {
        provider: 'venice',
        freeZone: { candidateId: 'free-venice-glm', originalCredits: 33 },
      },
      firstTokenPolicy: { timeoutMs: 5000, deadlineMs: 9000, catalogVersion: 7 },
    });
    // 没有 Surplus 的折扣底线、供应商白名单、并发和派不出去计数
    expect(model.freeZone).toBeUndefined();
    // 没配畅聊专用兜底：沿用模型目录兜底（OpenRouter 1017）
    expect(model.firstTokenPolicy?.fallback).toBeUndefined();
    expect(model.firstTokenPolicy?.fallbackModelId).toBe('deepseek/deepseek-v4.1-flash-1017');
  });

  it('带第二把 key 的目录模型把槽位交给生成链路，没配则不带', () => {
    const build = (entry: Record<string, unknown>) => {
      const catalog = catalogWith([entry]);
      const candidate = catalog.free_zone_models![0]!;
      const zone: FreeZoneSnapshot = {
        config: zoneConfig,
        listed: [{ source: 'catalog', candidate }],
        catalogModels: [candidate],
      };
      return buildFreeZoneResolvedModel({
        listed: zone.listed[0]!,
        zone,
        catalogSnapshot: { catalog, version: 7 },
        pricing: { fixedDeduction: { light: 15, standard: 33, premium: 55 } } as LlmPricingConfig,
        entitlement: { active: false, validUntil: null },
      });
    };
    const relay = { ...routerModel, provider: 'apipaths', provider_model_id: 'gemini-3.7-flash' };
    expect(build({ ...relay, key_slot: 'secondary' }).keySlot).toBe('secondary');
    expect(build(relay)).not.toHaveProperty('keySlot');
  });

  it('keeps the paid fallback even when a free-zone fallback channel is configured', () => {
    // 目录板块的模型用来给付费模型攒样本：兜底必须和付费一致，不能被畅聊专用兜底顶替
    const catalog = catalogWith([surplusModel]);
    const candidate = catalog.free_zone_models![0]!;
    const zone: FreeZoneSnapshot = {
      config: FreeZoneConfigSchema.parse({ ...zoneConfig, fallback: {} }),
      listed: [{ source: 'catalog', candidate }],
      catalogModels: [candidate],
    };
    const model = buildFreeZoneResolvedModel({
      listed: zone.listed[0]!,
      zone,
      catalogSnapshot: { catalog, version: 7 },
      pricing: { fixedDeduction: { light: 15, standard: 33, premium: 55 } } as LlmPricingConfig,
      entitlement: { active: false, validUntil: null },
    });
    expect(model).toMatchObject({ provider: 'surplus', providerModelId: 'glm-5' });
    // 没有畅聊候选那套折扣底线和白名单：Surplus 派单按付费路径读「模型供应商路由」规则
    expect(model.freeZone).toBeUndefined();
    expect(model.firstTokenPolicy?.fallback).toBeUndefined();
    expect(model.firstTokenPolicy).toMatchObject({
      fallbackModelId: 'deepseek/deepseek-v4.1-flash-1017',
      fallbackProviders: ['together', 'crusoe'],
      timeoutMs: 4000,
      deadlineMs: 9000,
    });
  });

  it('a pool candidate still uses the free-zone fallback channel once it is configured', () => {
    const catalog = catalogWith([]);
    const config = FreeZoneConfigSchema.parse({
      ...zoneConfig,
      screening: { ...zoneConfig.screening, blocked_providers: ['dashscope-cn', 'venice'] },
      fallback: {},
    });
    const candidate = { ...config.candidates[0]!, preferred_provider: 'deepseek' as const };
    const zone: FreeZoneSnapshot = {
      config,
      listed: [{ source: 'surplus', candidate, providers: ['google'] }],
      catalogModels: [],
    };
    const model = buildFreeZoneResolvedModel({
      listed: zone.listed[0]!,
      zone,
      catalogSnapshot: { catalog, version: 7 },
      pricing: { fixedDeduction: { light: 15, standard: 33, premium: 55 } } as LlmPricingConfig,
      entitlement: { active: false, validUntil: null },
    });
    expect(model.firstTokenPolicy).toMatchObject({
      fallbackModelId: 'deepseek-v4.1-flash-1017',
      fallback: {
        provider: 'surplus',
        providerModelId: 'deepseek-v4.1-flash-1017',
        surplusRoute: {
          providerOrder: ['mistral'],
          blocked: ['dashscope-cn', 'venice'],
          objective: 'latency',
          tolerancePct: 1000,
        },
      },
    });
    // 兜底没有折扣底线
    expect(model.firstTokenPolicy?.fallback?.surplusRoute).not.toHaveProperty('minDiscountPct');
    expect(model.firstTokenPolicy?.fallbackProviders).toBeUndefined();
    expect(model.freeZone?.preferredProvider).toBe('deepseek');
    expect(model.freeZone?.blockedProviders).toEqual(['dashscope-cn', 'venice']);
  });
});
