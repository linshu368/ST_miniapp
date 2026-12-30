import { CatalogSurplusFallbackSchema, FIRST_TOKEN_FALLBACK_MODEL_ID } from '@miniapp/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_CATALOG } from '../../platform/model-tiers.js';
import { resolveModelForUser } from './resolve-model.js';

const mocks = vi.hoisted(() => ({
  catalog: vi.fn(),
  selected: vi.fn(),
  entitlement: vi.fn(),
  correctSelected: vi.fn(),
}));

vi.mock('../../platform/model-tiers.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../platform/model-tiers.js')>()),
  fetchModelCatalogSnapshot: mocks.catalog,
}));
vi.mock('../../infrastructure/repositories/MiniappUserSettingsRepository.js', () => ({
  MiniappUserSettingsRepository: class {
    getSelectedModelId = mocks.selected;
    correctSelectedModelId = mocks.correctSelected;
  },
}));
vi.mock('../vip/vip-status.js', () => ({
  VipStatusService: class {
    getStatus = mocks.entitlement;
  },
}));

beforeEach(() => {
  Object.values(mocks).forEach((mock) => mock.mockReset());
  mocks.catalog.mockResolvedValue({ catalog: DEFAULT_CATALOG, version: 999 });
  mocks.selected.mockResolvedValue(DEFAULT_CATALOG.default_model_id);
  mocks.entitlement.mockResolvedValue({ active: true, valid_until: '2027-01-01T00:00:00Z' });
});

describe('one conversation preparation snapshot', () => {
  it('reuses the supplied selection and catalog for model identity, policy and quote', async () => {
    const model = DEFAULT_CATALOG.tiers[0]!.models[0]!;
    const result = await resolveModelForUser('user', {
      selectedModelId: model.id,
      catalogSnapshot: { catalog: DEFAULT_CATALOG, version: 77 },
    });
    expect(mocks.selected).not.toHaveBeenCalled();
    expect(mocks.catalog).not.toHaveBeenCalled();
    expect(result.modelId).toBe(model.id);
    expect(result.firstTokenPolicy?.catalogVersion).toBe(77);
    expect(result.billingContext).toMatchObject({
      modelId: model.id,
      provider: model.provider,
      providerModelId: model.provider_model_id,
      catalogVersion: 77,
    });
  });

  it('starts entitlement lookup before settings and instruction normalization finish', async () => {
    let select!: (value: string | null) => void;
    const selectedModelId = new Promise<string | null>((resolve) => {
      select = resolve;
    });
    const result = resolveModelForUser('user', {
      selectedModelId,
      catalogSnapshot: { catalog: DEFAULT_CATALOG, version: 77 },
    });
    expect(mocks.entitlement).toHaveBeenCalledExactlyOnceWith('user', expect.anything());
    expect(mocks.selected).not.toHaveBeenCalled();
    select(DEFAULT_CATALOG.default_model_id);
    await expect(result).resolves.toMatchObject({
      modelId: DEFAULT_CATALOG.default_model_id,
      billingContext: { catalogVersion: 77 },
    });
  });

  it('keeps standalone consumers compatible and reads their catalog only once', async () => {
    const result = await resolveModelForUser('user');
    expect(mocks.selected).toHaveBeenCalledExactlyOnceWith('user');
    expect(mocks.catalog).toHaveBeenCalledOnce();
    expect(result.billingContext?.catalogVersion).toBe(999);
  });
});

describe('大世界卡里不给用的引擎', () => {
  const light = DEFAULT_CATALOG.tiers[0]!;
  const add = (id: string, upstream: string) => ({
    ...light.models[0]!,
    id,
    provider_model_id: upstream,
    openrouter_model_id: upstream,
  });
  const catalog = {
    ...DEFAULT_CATALOG,
    tiers: [
      {
        ...light,
        models: [add('neon', 'google/gemini-helium'), add('slow', 'google/gemini-4-hydrogen')],
      },
      ...DEFAULT_CATALOG.tiers,
    ],
  };
  const resolve = (cardFormat: 'simple' | 'advanced') =>
    resolveModelForUser('user', {
      selectedModelId: 'slow',
      catalogSnapshot: { catalog, version: 5 },
      cardFormat: Promise.resolve(cardFormat),
    });

  it('这一轮换成同档的 Gemini，不改玩家存着的选择；纯文本卡照用', async () => {
    await expect(resolve('advanced')).resolves.toMatchObject({
      providerModelId: 'google/gemini-helium',
      billingContext: { modelId: 'neon' },
    });
    await expect(resolve('simple')).resolves.toMatchObject({
      providerModelId: 'google/gemini-4-hydrogen',
      billingContext: { modelId: 'slow' },
    });
    expect(mocks.correctSelected).not.toHaveBeenCalled();
  });
});

describe('paid model fallback target', () => {
  const surplusFallback = CatalogSurplusFallbackSchema.parse({
    surplus_model: 'deepseek-v4.1-flash-1017',
    preferred_provider: 'deepseek',
    backup_provider: 'mistral',
    min_discount_pct: 30,
    route_objective: 'latency',
    price_tolerance_pct: 20,
    blocked_providers: ['mordiem'],
  });
  const [withOwn, ...rest] = DEFAULT_CATALOG.tiers;
  const catalog = {
    ...DEFAULT_CATALOG,
    tiers: [
      {
        ...withOwn!,
        models: withOwn!.models.map((model, index) =>
          index === 0 ? { ...model, surplus_fallback: surplusFallback } : model
        ),
      },
      ...rest,
    ],
  };

  it('sends a model with its own Surplus fallback to Surplus using only its own route', async () => {
    const result = await resolveModelForUser('user', {
      selectedModelId: withOwn!.models[0]!.id,
      catalogSnapshot: { catalog, version: 5 },
    });
    expect(result.firstTokenPolicy).toMatchObject({
      fallbackModelId: 'deepseek-v4.1-flash-1017',
      fallback: {
        provider: 'surplus',
        providerModelId: 'deepseek-v4.1-flash-1017',
        surplusRoute: {
          providerOrder: ['deepseek', 'mistral'],
          blocked: ['mordiem'],
          minDiscountPct: 30,
          objective: 'latency',
          tolerancePct: 20,
        },
      },
    });
    expect(result.firstTokenPolicy?.fallbackProviders).toBeUndefined();
  });

  it('keeps models without one on the catalog-wide OpenRouter fallback', async () => {
    const other = rest.flatMap((tier) => tier.models)[0] ?? withOwn!.models[1]!;
    const result = await resolveModelForUser('user', {
      selectedModelId: other.id,
      catalogSnapshot: { catalog, version: 5 },
    });
    expect(result.firstTokenPolicy?.fallback).toBeUndefined();
    expect(result.firstTokenPolicy?.fallbackModelId).toBe(
      DEFAULT_CATALOG.fallback_model_id ?? FIRST_TOKEN_FALLBACK_MODEL_ID
    );
  });
});
