import { describe, expect, it } from 'vitest';
import {
  LlmPricingConfigSchema,
  ModelCatalogSchema,
  resolveEffectiveSelectedModelId,
  resolveEnabledCatalogModel,
  resolveRuntimeCatalogModel,
  toPublicModelCatalog,
  resolveFallbackProviders,
  ProviderModelSummarySchema,
} from '../api/models.js';
import { LLM_PROVIDER_CAPABILITIES } from '../api/model-providers.js';

describe('ProviderModelSummarySchema capabilities', () => {
  const model = {
    provider: 'surplus',
    id: 'vendor/model',
    name: 'Model',
    description: null,
    context_length: null,
    prompt_usd_per_token: 0,
    completion_usd_per_token: 0,
    status: 'available',
    raw_status_label: null,
  };

  it('keeps old summaries valid and preserves bounded optional parameter names', () => {
    expect(ProviderModelSummarySchema.parse(model).supported_parameters).toBeUndefined();
    expect(
      ProviderModelSummarySchema.parse({ ...model, supported_parameters: ['reasoning_effort'] })
        .supported_parameters
    ).toEqual(['reasoning_effort']);
    expect(
      ProviderModelSummarySchema.safeParse({ ...model, supported_parameters: ['arbitrary value'] })
        .success
    ).toBe(false);
    expect(
      ProviderModelSummarySchema.safeParse({
        ...model,
        supported_parameters: Array(129).fill('reasoning'),
      }).success
    ).toBe(false);
  });
});

describe('LlmPricingConfigSchema', () => {
  it('validates fixed per-round deductions', () => {
    expect(
      LlmPricingConfigSchema.parse({
        fixedDeduction: {
          light: 15,
          standard: 30,
          premium: 50,
        },
      }).fixedDeduction
    ).toEqual({ light: 15, standard: 30, premium: 50 });
  });

  it('strips leftover exchangeRate, markup and free-model fields', () => {
    expect(
      LlmPricingConfigSchema.parse({
        exchangeRate: 680,
        markup: 2.5,
        fixedDeduction: {
          freeQuotaExhausted: 10,
          light: 15,
          standard: 30,
          premium: 50,
        },
      })
    ).toEqual({
      fixedDeduction: {
        light: 15,
        standard: 30,
        premium: 50,
      },
    });
  });
});

const validCatalog = {
  default_model_id: 'flash',
  tiers: [
    {
      tier: 'light',
      label: 'Light',
      color: '#ffffff',
      cost_hint: 'Low cost',
      sort_order: 0,
      models: [
        {
          id: 'flash',
          openrouter_model_id: 'google/gemini-flash',
          display_name: 'Gemini Flash',
          tagline: 'Fast',
          enabled: true,
          sort_order: 0,
        },
      ],
    },
  ],
};

describe('ModelCatalogSchema', () => {
  it('keeps fallback provider pairs bound to their model and rejects duplicates', () => {
    const parsed = ModelCatalogSchema.parse({
      ...validCatalog,
      fallback_provider_routes: [
        { model_id: 'vendor/fast', preferred_providers: ['provider-a', 'provider-b'] },
      ],
    });
    expect(resolveFallbackProviders(parsed)).toEqual(['together', 'crusoe']);
    expect(resolveFallbackProviders({ ...parsed, fallback_model_id: 'vendor/fast' })).toEqual([
      'provider-a',
      'provider-b',
    ]);
    expect(
      resolveFallbackProviders({ ...parsed, fallback_model_id: 'vendor/new' })
    ).toBeUndefined();
    expect(
      ModelCatalogSchema.safeParse({
        ...validCatalog,
        fallback_provider_routes: [
          { model_id: 'vendor/fast', preferred_providers: ['Together', 'together'] },
        ],
      }).success
    ).toBe(false);
    expect(
      ModelCatalogSchema.safeParse({
        ...validCatalog,
        fallback_provider_routes: [
          { model_id: 'vendor/fast', preferred_providers: ['a', 'b'] },
          { model_id: 'VENDOR/FAST', preferred_providers: ['c', 'd'] },
        ],
      }).success
    ).toBe(false);
  });
  it('defaults legacy models and validates manual first-token budgets', () => {
    const parsed = ModelCatalogSchema.parse(validCatalog);
    expect(parsed.fallback_model_id).toBe('deepseek/deepseek-v4.1-flash-1017');
    expect(parsed.first_token_deadline_ms).toBe(6000);
    expect(parsed.fallback_timeout_ms).toBe(2000);
    expect(parsed.first_token_timeout_rate_target).toBe(0.01);
    expect(parsed.tiers[0]?.models[0]?.first_token_timeout_ms).toBe(4000);
    const publicCatalog = toPublicModelCatalog(parsed);
    expect(publicCatalog.first_token_deadline_ms).toBe(6000);
    expect(publicCatalog).not.toHaveProperty('fallback_model_id');
    expect(publicCatalog).not.toHaveProperty('fallback_timeout_ms');
    expect(publicCatalog).not.toHaveProperty('first_token_timeout_rate_target');
    expect(publicCatalog.tiers[0]?.models[0]).not.toHaveProperty('first_token_timeout_ms');
    for (const value of [null, '4000', 0, -1, 4000.5, 10000, 110001]) {
      const invalid = structuredClone(validCatalog) as Record<string, unknown>;
      const tiers = invalid.tiers as Array<{ models: Array<Record<string, unknown>> }>;
      tiers[0]!.models[0]!.first_token_timeout_ms = value;
      expect(ModelCatalogSchema.safeParse(invalid).success, String(value)).toBe(false);
    }
  });
  it('只允许中转类供应商指定第二把 key，且不对外下发', () => {
    const withSlot = (provider: string, key_slot: string) => {
      const catalog = structuredClone(validCatalog) as Record<string, unknown>;
      const tiers = catalog.tiers as Array<{ models: Array<Record<string, unknown>> }>;
      Object.assign(tiers[0]!.models[0]!, {
        provider,
        provider_model_id: 'gemini-3.7-flash',
        key_slot,
      });
      return catalog;
    };
    const parsed = ModelCatalogSchema.parse(withSlot('apipaths', 'secondary'));
    expect(parsed.tiers[0]?.models[0]?.key_slot).toBe('secondary');
    expect(toPublicModelCatalog(parsed).tiers[0]?.models[0]).not.toHaveProperty('key_slot');
    expect(ModelCatalogSchema.safeParse(withSlot('openrouter', 'secondary')).success).toBe(false);
    expect(ModelCatalogSchema.safeParse(withSlot('apipaths', 'third')).success).toBe(false);
    // 不写槽位的旧目录照常解析
    expect(ModelCatalogSchema.parse(validCatalog).tiers[0]?.models[0]).not.toHaveProperty(
      'key_slot'
    );
  });
  it('默认关思考的标记下发给前端，没写的旧目录不带这个字段', () => {
    const catalog = structuredClone(validCatalog) as Record<string, unknown>;
    const tiers = catalog.tiers as Array<{ models: Array<Record<string, unknown>> }>;
    tiers[0]!.models[0]!.thinking_default_off = true;
    const listed = (value: unknown) =>
      toPublicModelCatalog(ModelCatalogSchema.parse(value)).tiers[0]?.models[0];
    expect(listed(catalog)).toHaveProperty('thinking_default_off', true);
    expect(listed(validCatalog)).not.toHaveProperty('thinking_default_off');
  });
  it('validates the fallback launch reserve against the shared deadline', () => {
    expect(
      ModelCatalogSchema.parse({ ...validCatalog, fallback_timeout_ms: 2500 }).fallback_timeout_ms
    ).toBe(2500);
    for (const value of [null, '2000', 0, -1, 2000.5, 10000]) {
      expect(
        ModelCatalogSchema.safeParse({ ...validCatalog, fallback_timeout_ms: value }).success
      ).toBe(false);
    }
    const overlapping = ModelCatalogSchema.parse({
      ...validCatalog,
      first_token_deadline_ms: 10000,
      fallback_timeout_ms: 7000,
    });
    expect(overlapping.tiers[0]?.models[0]?.first_token_timeout_ms).toBe(4000);
    expect(overlapping.fallback_timeout_ms).toBe(7000);
    // Launch thresholds can overlap; the schema must not sum them as sequential lifetimes.
    expect(overlapping.first_token_deadline_ms).toBe(10000);
  });
  it('accepts operator-selected fallback IDs and rejects invalid IDs', () => {
    expect(
      ModelCatalogSchema.parse({ ...validCatalog, fallback_model_id: 'vendor/flash:free' })
        .fallback_model_id
    ).toBe('vendor/flash:free');
    for (const fallback_model_id of ['', 'no-vendor', 'vendor/with space', null, 42]) {
      expect(ModelCatalogSchema.safeParse({ ...validCatalog, fallback_model_id }).success).toBe(
        false
      );
    }
  });
  it('accepts a catalog whose default identifies a model', () => {
    expect(ModelCatalogSchema.safeParse(validCatalog).success).toBe(true);
    expect(ModelCatalogSchema.parse(validCatalog).tiers[0]!.models[0]).toMatchObject({
      provider: 'openrouter',
      provider_model_id: 'google/gemini-flash',
      openrouter_model_id: 'google/gemini-flash',
    });
  });

  it('rejects an unknown default model id', () => {
    expect(
      ModelCatalogSchema.safeParse({ ...validCatalog, default_model_id: 'missing' }).success
    ).toBe(false);
  });

  it('rejects a disabled default model and duplicate tier keys', () => {
    const disabledDefault = structuredClone(validCatalog);
    disabledDefault.tiers[0]!.models[0]!.enabled = false;
    expect(ModelCatalogSchema.safeParse(disabledDefault).success).toBe(false);

    const duplicateTier = structuredClone(validCatalog);
    duplicateTier.tiers.push({
      ...structuredClone(duplicateTier.tiers[0]!),
      models: [
        {
          ...structuredClone(duplicateTier.tiers[0]!.models[0]!),
          id: 'another-model',
          openrouter_model_id: 'vendor/another-model',
        },
      ],
    });
    expect(ModelCatalogSchema.safeParse(duplicateTier).success).toBe(false);
  });

  it('rejects long taglines', () => {
    const invalidCatalog = structuredClone(validCatalog);
    const model = invalidCatalog.tiers[0]?.models[0];
    if (!model) throw new Error('test fixture must include a model');
    model.tagline = 'x'.repeat(41);

    expect(ModelCatalogSchema.safeParse(invalidCatalog).success).toBe(false);
  });

  it('rejects duplicate provider model mappings', () => {
    const duplicateMapping = structuredClone(validCatalog);
    duplicateMapping.tiers[0]!.models.push({
      ...structuredClone(duplicateMapping.tiers[0]!.models[0]!),
      id: 'another-stable-id',
    });

    expect(ModelCatalogSchema.safeParse(duplicateMapping).success).toBe(false);
  });

  it('accepts Venice model mappings and scopes duplicate checks by provider', () => {
    const catalog = structuredClone(validCatalog) as {
      tiers: Array<{ models: Array<Record<string, unknown>> }>;
    };
    catalog.tiers[0]!.models.push({
      id: 'venice-flash',
      provider: 'venice',
      provider_model_id: 'google/gemini-flash',
      openrouter_model_id: 'google/gemini-flash',
      display_name: 'Venice Flash',
      tagline: 'Venice',
      enabled: true,
      sort_order: 1,
    });

    const parsed = ModelCatalogSchema.parse(catalog);
    expect(parsed.tiers[0]!.models[1]).toMatchObject({
      provider: 'venice',
      provider_model_id: 'google/gemini-flash',
    });
  });

  it('accepts Surplus model mappings and scopes duplicate checks by provider', () => {
    const catalog = structuredClone(validCatalog) as {
      tiers: Array<{ models: Array<Record<string, unknown>> }>;
    };
    catalog.tiers[0]!.models.push({
      id: 'surplus-flash',
      provider: 'surplus',
      provider_model_id: 'google/gemini-flash',
      openrouter_model_id: 'google/gemini-flash',
      display_name: 'Surplus Flash',
      tagline: 'Surplus',
      enabled: true,
      sort_order: 1,
    });

    const parsed = ModelCatalogSchema.parse(catalog);
    expect(parsed.tiers[0]!.models[1]).toMatchObject({
      provider: 'surplus',
      provider_model_id: 'google/gemini-flash',
    });
    expect(LLM_PROVIDER_CAPABILITIES.surplus).toMatchObject({
      label: 'Surplus Intelligence',
      defaultBaseUrl: 'https://api.surplusintelligence.ai/v1',
      apiKeyEnv: 'SURPLUS_API_KEY',
      baseUrlEnv: 'SURPLUS_API_BASE_URL',
    });
  });

  it('rejects OpenRouter provider ids that are not OpenRouter slugs', () => {
    const catalog = structuredClone(validCatalog) as {
      tiers: Array<{ models: Array<Record<string, unknown>> }>;
    };
    catalog.tiers[0]!.models[0]!.provider_model_id = 'venice-uncensored';
    catalog.tiers[0]!.models[0]!.openrouter_model_id = 'venice-uncensored';
    expect(ModelCatalogSchema.safeParse(catalog).success).toBe(false);
  });

  it('enforces stable ids, required taglines and hex colors', () => {
    const invalidCatalog = structuredClone(validCatalog);
    invalidCatalog.tiers[0]!.color = 'purple';
    invalidCatalog.tiers[0]!.models[0]!.id = 'Vendor/Model';
    invalidCatalog.tiers[0]!.models[0]!.tagline = '';
    expect(ModelCatalogSchema.safeParse(invalidCatalog).success).toBe(false);
  });

  it('drops leftover markup and free-model fields', () => {
    const legacy = structuredClone(validCatalog) as {
      tiers: Array<{ models: Array<Record<string, unknown>> }>;
    };
    const model = legacy.tiers[0]!.models[0]!;
    model.is_free = true;
    model.markup = 0;
    model.deduct_markup = 1;

    const parsed = ModelCatalogSchema.parse(legacy).tiers[0]!.models[0]!;
    expect(parsed).not.toHaveProperty('is_free');
    expect(parsed).not.toHaveProperty('markup');
    expect(parsed).not.toHaveProperty('deduct_markup');
  });
});

describe('OpenRouter model helpers', () => {
  it('resolves enabled stable ids and rejects unknown or disabled models', () => {
    const catalog = ModelCatalogSchema.parse(validCatalog);
    expect(resolveEnabledCatalogModel(catalog, 'flash').openrouter_model_id).toBe(
      'google/gemini-flash'
    );
    expect(() => resolveEnabledCatalogModel(catalog, 'missing')).toThrow('unknown model id');

    const disabledCatalog = structuredClone(catalog);
    disabledCatalog.tiers[0]!.models[0]!.enabled = false;
    expect(() => resolveEnabledCatalogModel(disabledCatalog, 'flash')).toThrow('model is disabled');
  });

  it('projects a provider-safe public catalog', () => {
    const catalog = ModelCatalogSchema.parse(validCatalog);
    const publicCatalog = toPublicModelCatalog(catalog);

    expect(publicCatalog.tiers[0]?.key).toBe('light');
    expect(publicCatalog.tiers[0]?.models[0]).not.toHaveProperty('openrouter_model_id');
    expect(publicCatalog.tiers[0]?.models[0]).not.toHaveProperty('provider');
    expect(publicCatalog.tiers[0]?.models[0]).not.toHaveProperty('provider_model_id');
    expect(publicCatalog.tiers[0]?.models[0]).not.toHaveProperty('enabled');
  });

  it('falls back to the default when a stored selection is unavailable', () => {
    const catalog = ModelCatalogSchema.parse(validCatalog);
    expect(resolveEffectiveSelectedModelId(catalog, 'flash')).toBe('flash');
    expect(resolveEffectiveSelectedModelId(catalog, 'removed')).toBe('flash');
    expect(resolveEffectiveSelectedModelId(catalog, null)).toBe('flash');
  });

  it('resolves runtime mappings from catalogs that fail display-only validation', () => {
    const legacyDisplayCatalog = structuredClone(validCatalog);
    legacyDisplayCatalog.tiers[0]!.color = 'purple';
    legacyDisplayCatalog.tiers[0]!.models[0]!.tagline = '';

    expect(ModelCatalogSchema.safeParse(legacyDisplayCatalog).success).toBe(false);
    expect(resolveRuntimeCatalogModel(legacyDisplayCatalog, 'flash', false)).toEqual({
      id: 'flash',
      provider: 'openrouter',
      provider_model_id: 'google/gemini-flash',
      openrouter_model_id: 'google/gemini-flash',
    });
  });

  it('never treats an unknown stable id as a provider model id', () => {
    expect(resolveRuntimeCatalogModel(validCatalog, 'vendor/unknown', false)).toBeNull();
    expect(resolveRuntimeCatalogModel(validCatalog, 'vendor/unknown')).toEqual({
      id: 'flash',
      provider: 'openrouter',
      provider_model_id: 'google/gemini-flash',
      openrouter_model_id: 'google/gemini-flash',
    });
  });
});
