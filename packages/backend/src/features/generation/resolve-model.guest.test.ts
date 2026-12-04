import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_FREE_ZONE_MODEL_ID, FreeZoneConfigSchema } from '@miniapp/shared';
import { evaluateFreeZoneAccess } from '../free-zone/access.js';
import { DEFAULT_CATALOG } from '../../platform/model-tiers.js';

const mocks = vi.hoisted(() => ({
  settle: vi.fn(),
  build: vi.fn(),
  isOpen: vi.fn(),
  selected: vi.fn(),
  correctSelected: vi.fn(),
  entitlement: vi.fn(),
  defaultFree: vi.fn(),
  facts: vi.fn(),
}));
vi.mock('../../platform/model-tiers.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../platform/model-tiers.js')>()),
  getPricingConfig: async () => ({ fixedDeduction: {} }),
}));
vi.mock('../free-zone/selection.js', () => ({
  settleFreeZoneSelection: mocks.settle,
  isFreeZoneOpenForTurn: mocks.isOpen,
}));
vi.mock('../free-zone/resolved-model.js', () => ({ buildFreeZoneResolvedModel: mocks.build }));
vi.mock('../free-zone/usage-limit.js', () => ({ createFreeZoneUsageLoader: () => vi.fn() }));
vi.mock('../free-zone/default-experiment.js', () => ({
  resolveDefaultFreeModelId: mocks.defaultFree,
}));
vi.mock('../free-zone/access-facts.js', () => ({ createAccessFactsLoader: mocks.facts }));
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
import { resolveModelForUser } from './resolve-model.js';

const snapshot = { catalog: DEFAULT_CATALOG, version: 5 };
const guestTurn = () =>
  resolveModelForUser('guest', {
    selectedModelId: null,
    catalogSnapshot: snapshot,
    characterId: 'character',
    guest: true,
  });

beforeEach(() => {
  vi.clearAllMocks();
  mocks.build.mockReturnValue({ modelId: DEFAULT_FREE_ZONE_MODEL_ID, freeZone: true });
});

describe('web guest model', () => {
  it('always uses the baseline free model, judged as a brand-new user, with no reads or writes', async () => {
    mocks.settle.mockResolvedValue({
      usable: { listed: { candidate: { id: DEFAULT_FREE_ZONE_MODEL_ID } }, snapshot: {} },
      modelId: DEFAULT_FREE_ZONE_MODEL_ID,
      replacement: null,
    });
    await expect(guestTurn()).resolves.toMatchObject({ modelId: DEFAULT_FREE_ZONE_MODEL_ID });
    const input = mocks.settle.mock.calls[0]![0];
    expect(input.persistedModelId).toBe(DEFAULT_FREE_ZONE_MODEL_ID);
    const facts = await input.loadFacts();
    expect(Date.now() - Date.parse(facts.createdAt)).toBeLessThan(60_000);
    expect(facts.vipValidUntil).toBeNull();
    expect(mocks.build.mock.calls[0]![0].entitlement).toEqual({ active: false, validUntil: null });
    // 不读设置、VIP、注册时间与实验分组，也不写回选择
    for (const mock of [
      mocks.selected,
      mocks.correctSelected,
      mocks.entitlement,
      mocks.defaultFree,
      mocks.facts,
      mocks.isOpen,
    ])
      expect(mock).not.toHaveBeenCalled();
  });
  it('is inside the new-user trial at the very moment it is judged (production 12-04 regression)', async () => {
    mocks.settle.mockResolvedValue({ usable: null, modelId: null, replacement: null });
    await guestTurn().catch(() => undefined);
    const input = mocks.settle.mock.calls[0]![0];
    // 判定在读事实之后才发生：读事实晚几毫秒，注册时间也不能晚于判定时刻
    await new Promise((resolve) => setTimeout(resolve, 5));
    const facts = await input.loadFacts();
    const config = FreeZoneConfigSchema.parse({
      enabled: true,
      access: { enabled: true, trial_since: '2026-11-18T16:00:00Z', trial_hours: 36 },
    });
    const access = evaluateFreeZoneAccess({ config, now: input.now, facts });
    expect(access.state).toMatchObject({ kind: 'open', via: 'trial' });
  });
  it('refuses the turn instead of falling back to a paid model', async () => {
    mocks.settle.mockResolvedValue({
      usable: null,
      modelId: DEFAULT_CATALOG.default_model_id,
      replacement: { reason: 'closed', toPaid: true },
    });
    await expect(guestTurn()).rejects.toMatchObject({ code: 'guest_chat_unavailable' });
    expect(mocks.build).not.toHaveBeenCalled();
    expect(mocks.correctSelected).not.toHaveBeenCalled();
  });
});
