/**
 * backend / features / generation / resolve-model.ts
 *
 * 权威模型解析。三步：读持久化的模型选择 → 取模型目录快照 → 解析成实际路由到的上游模型。
 *
 * 模型选择只以后端持久化设置为权威来源，客户端请求体里带来的 model 一律被覆盖：
 * 前端的运行时状态可能停留在旧模型，信任它会出现 UI 已切换、实际生成与计费仍走旧模型。
 *
 * 解析动作独立成函数而不是留在生成出口内部，是因为调用方要先拿到 model 才能组 prompt，
 * 而计费上下文又要按同一个模型取；两处各解析一次必然漂移。
 */

import {
  DEFAULT_FIRST_TOKEN_TIMEOUT_MS,
  DEFAULT_FREE_ZONE_MODEL_ID,
  DEFAULT_FIRST_TOKEN_DEADLINE_MS,
  DEFAULT_FALLBACK_TOKEN_TIMEOUT_MS,
  DEFAULT_FIRST_TOKEN_TIMEOUT_RATE_TARGET,
  FIRST_TOKEN_FALLBACK_MODEL_ID,
  isFreeZoneModelId,
  pickKeySlot,
  resolveEffectiveSelectedModelId,
  resolveFallbackProviders,
  resolveEnabledCatalogModel,
  type CardFormat,
  type FreeZoneLimitSwitch,
  type LlmModelProvider,
  type ModelCatalog,
  type ModelCatalogModel,
} from '@miniapp/shared';
import {
  fetchModelCatalogSnapshot,
  getModelBillingContext,
  getPricingConfig,
} from '../../platform/model-tiers.js';
import { createAccessFactsLoader } from '../free-zone/access-facts.js';
import {
  isFreeZoneOpenForTurn,
  settleFreeZoneSelection,
  type SelectionReplacement,
} from '../free-zone/selection.js';
import { createFreeZoneUsageLoader } from '../free-zone/usage-limit.js';
import { buildFreeZoneResolvedModel } from '../free-zone/resolved-model.js';
import { applyPremiumFirst5Experiment } from '../free-zone/premium-first5-experiment.js';
import { MiniappUserSettingsRepository } from '../../infrastructure/repositories/MiniappUserSettingsRepository.js';
import { createLogger } from '../../lib/logger.js';
import { VipStatusService } from '../vip/vip-status.js';
import { resolveTextModelSelection } from './billing/text-billing.js';
import { freeZoneFallbackRoute } from './providers/surplus-route.js';
import { modelsForCard } from './world-card-models.js';
import type { ResolvedModel } from './types.js';
import { ConversationRepositoryError } from '../../infrastructure/repositories/conversation-errors.js';

let userSettingsRepository: MiniappUserSettingsRepository | null = null;
let vipStatusService: VipStatusService | null = null;

function userSettings(): MiniappUserSettingsRepository {
  return (userSettingsRepository ??= new MiniappUserSettingsRepository());
}

function vipStatus(): VipStatusService {
  return (vipStatusService ??= new VipStatusService());
}

export interface AuthoritativeModel {
  /** 模型目录的 stable id */
  modelId: string;
  /** 实际路由到的上游模型 */
  provider: LlmModelProvider;
  providerModelId: string;
  openRouterModelId: string;
}

/**
 * 把持久化的模型选择解析成本次生成实际使用的上游模型。
 *
 * 取 persistedModelId 作入参而不是内部读用户设置，是为了让本函数保持纯解析、
 * 便于单测直接喂各种历史选择值。
 */
export async function resolveAuthoritativeModel(
  persistedModelId: string | null
): Promise<AuthoritativeModel> {
  const snapshot = await fetchModelCatalogSnapshot();
  const effectiveModelId = resolveEffectiveSelectedModelId(snapshot.catalog, persistedModelId);
  const model = resolveEnabledCatalogModel(snapshot.catalog, effectiveModelId);
  return {
    modelId: model.id,
    provider: model.provider,
    providerModelId: model.provider_model_id,
    openRouterModelId: model.openrouter_model_id,
  };
}

/**
 * 对话链路的模型解析入口：在权威模型之上补齐计费所需的档位与免费属性。
 */
export async function resolveModelForUser(
  userId: string,
  preparation?: {
    selectedModelId: string | null | Promise<string | null>;
    catalogSnapshot?: Awaited<ReturnType<typeof fetchModelCatalogSnapshot>>;
    /** 畅聊范围限自创卡时要判断这张卡是不是用户自己的 */
    characterId?: string | null;
    /** 大世界卡里有的引擎不给用，见 world-card-models.ts；缺省按纯文本卡 */
    cardFormat?: CardFormat | Promise<CardFormat>;
    /** Web 游客：固定免费模型，不看设置、不进实验、不写回 */
    guest?: boolean;
    /** 角色卡试聊：只用畅聊模型（试聊里选的），不看设置、不进实验、不写回 */
    creatorTest?: { modelId: string | null };
  }
): Promise<ResolvedModel> {
  const log = createLogger('generation');
  if (preparation?.guest)
    return resolveGuestModel(userId, preparation.characterId ?? null, preparation.catalogSnapshot);
  if (preparation?.creatorTest)
    return resolveCreatorTestModel(
      userId,
      preparation.characterId ?? null,
      preparation.creatorTest.modelId,
      preparation.catalogSnapshot
    );
  const [selectedModelId, fullSnapshot, entitlement, cardFormat] = await Promise.all([
    preparation ? preparation.selectedModelId : userSettings().getSelectedModelId(userId),
    preparation?.catalogSnapshot ?? fetchModelCatalogSnapshot(),
    vipStatus().getStatus(userId, log),
    preparation?.cardFormat ?? 'simple',
  ]);
  const forCard = modelsForCard(fullSnapshot.catalog, cardFormat, selectedModelId);
  const storedModelId = forCard.selectedModelId;
  const snapshot = { ...fullSnapshot, catalog: forCard.catalog };
  const freeZone = await resolveFreeZoneTurn({
    userId,
    persistedModelId: storedModelId,
    characterId: preparation?.characterId ?? null,
    snapshot,
    entitlement: { active: entitlement.active, validUntil: entitlement.valid_until },
    log,
  });
  if (freeZone.model) return freeZone.model;
  const persistedModelId = freeZone.persistedModelId;
  const freeZoneSwitch = freeZone.limitSwitch ? { freeZoneSwitch: freeZone.limitSwitch } : {};
  const selection = resolveTextModelSelection({
    catalog: snapshot.catalog,
    persistedModelId,
    vipActive: entitlement.active,
  });
  if (selection.vipFallback && selection.modelId !== persistedModelId) {
    try {
      await userSettings().correctSelectedModelId(userId, selection.modelId);
      log.biz.info(
        {
          event: 'llm.model.vip_fallback',
          userId,
          fromModelId: persistedModelId,
          toModelId: selection.modelId,
          vipActive: entitlement.active,
        },
        'VIP 已失效，本轮回落轻量模型'
      );
    } catch (err) {
      log.sys.error(
        {
          err,
          event: 'llm.model.vip_fallback_persist_failed',
          userId,
          fromModelId: persistedModelId,
          toModelId: selection.modelId,
        },
        '回落轻量模型后写回选择失败，本轮仍使用轻量'
      );
    }
  }

  const billing = await getModelBillingContext(
    { provider: selection.provider, providerModelId: selection.providerModelId },
    snapshot
  );
  const catalogModel = resolveEnabledCatalogModel(snapshot.catalog, selection.modelId);
  // 配了分桶时每轮随机抽一把 key：这一轮的首发调用和 st_chat_turns 的 key_slot 标签用同一把
  const keySlot = pickKeySlot(catalogModel);
  return {
    modelId: billing.modelId ?? selection.modelId,
    provider: billing.provider,
    providerModelId: billing.providerModelId,
    openRouterModelId: selection.openRouterModelId,
    ...(keySlot ? { keySlot } : {}),
    tier: billing.modelTier,
    billingContext: billing,
    firstTokenPolicy: {
      ...paidFallbackTarget(snapshot.catalog, catalogModel),
      timeoutMs: catalogModel.first_token_timeout_ms ?? DEFAULT_FIRST_TOKEN_TIMEOUT_MS,
      fallbackTimeoutMs: snapshot.catalog.fallback_timeout_ms ?? DEFAULT_FALLBACK_TOKEN_TIMEOUT_MS,
      // 单个模型可放宽总时限，首发等待随之变长（兜底预留不变），不影响目录里其他模型
      deadlineMs:
        catalogModel.first_token_deadline_ms ??
        snapshot.catalog.first_token_deadline_ms ??
        DEFAULT_FIRST_TOKEN_DEADLINE_MS,
      timeoutRateTarget:
        snapshot.catalog.first_token_timeout_rate_target ?? DEFAULT_FIRST_TOKEN_TIMEOUT_RATE_TARGET,
      catalogVersion: snapshot.version,
    },
    entitlement: {
      active: entitlement.active,
      validUntil: entitlement.valid_until,
    },
    ...freeZoneSwitch,
  };
}

/**
 * 付费模型的兜底目标：模型自己配了 Surplus 兜底就用它（路由只看自己这份，不套「模型供应商路由」里
 * 同名模型的底线），否则用目录全局的 OpenRouter 兜底。
 */
function paidFallbackTarget(
  catalog: ModelCatalog,
  catalogModel: ModelCatalogModel
): Pick<
  NonNullable<ResolvedModel['firstTokenPolicy']>,
  'fallback' | 'fallbackModelId' | 'fallbackProviders'
> {
  const own = catalogModel.surplus_fallback;
  if (own) {
    return {
      fallback: {
        provider: 'surplus',
        providerModelId: own.surplus_model,
        surplusRoute: freeZoneFallbackRoute(own, own.blocked_providers),
      },
      // 冻结进本轮请求记录：兜底 attempt 的模型名以它为准
      fallbackModelId: own.surplus_model,
    };
  }
  return {
    fallbackModelId: catalog.fallback_model_id ?? FIRST_TOKEN_FALLBACK_MODEL_ID,
    fallbackProviders: resolveFallbackProviders(catalog),
  };
}

const NO_ENTITLEMENT: ResolvedModel['entitlement'] = { active: false, validUntil: null };

/**
 * Web 游客只用畅聊基准免费模型（2026-12-04 用户定）。按「刚注册」判定开放，
 * 不读注册时间与实验分组，也不写用户设置。
 * 免费模型不可用（栏目关闭/下架/用满且无同系列可换）时拒绝本轮，绝不落到付费模型上扣费。
 */
async function resolveGuestModel(
  userId: string,
  characterId: string | null,
  catalogSnapshot: Awaited<ReturnType<typeof fetchModelCatalogSnapshot>> | undefined
): Promise<ResolvedModel> {
  const snapshot = catalogSnapshot ?? (await fetchModelCatalogSnapshot());
  // 「刚注册」与判定时刻必须是同一个时间点：注册时间哪怕晚 1 毫秒，新人试用就算还没开始，栏目判成关闭。
  const now = new Date();
  const settled = await settleFreeZoneSelection({
    persistedModelId: DEFAULT_FREE_ZONE_MODEL_ID,
    userId,
    characterId,
    catalog: snapshot.catalog,
    now,
    loadFacts: () =>
      Promise.resolve({
        createdAt: now.toISOString(),
        vipValidUntil: null,
        lastVipGrantAt: null,
      }),
    loadUsage: createFreeZoneUsageLoader(userId, { vipActive: false }),
  });
  if (!settled.usable) {
    createLogger('generation').biz.warn(
      {
        event: 'free_zone.guest_unavailable',
        userId,
        reason: settled.replacement?.reason ?? 'not_free',
      },
      '游客免费模型不可用，请他注册'
    );
    throw new ConversationRepositoryError('guest_chat_unavailable', '游客免费模型不可用');
  }
  return buildFreeZoneResolvedModel({
    listed: settled.usable.listed,
    zone: settled.usable.snapshot,
    catalogSnapshot: snapshot,
    pricing: await getPricingConfig(),
    entitlement: NO_ENTITLEMENT,
  });
}

/**
 * 角色卡试聊（2026-12-10 用户定）：只用畅聊模型、不扣星尘。作者试聊等同运营临时给了一段畅聊——
 * 不看新人/会员/进群时段，不传用量 = 不受、也不占每日次数。选的模型下架时按同系列换；
 * 栏目整体关闭或没有在架模型时拒绝本轮，绝不落到付费模型上扣费。
 */
async function resolveCreatorTestModel(
  userId: string,
  characterId: string | null,
  requestedModelId: string | null,
  catalogSnapshot: Awaited<ReturnType<typeof fetchModelCatalogSnapshot>> | undefined
): Promise<ResolvedModel> {
  const log = createLogger('generation');
  const now = new Date();
  const [snapshot, entitlement] = await Promise.all([
    catalogSnapshot ?? fetchModelCatalogSnapshot(),
    vipStatus().getStatus(userId, log),
  ]);
  const settled = await settleFreeZoneSelection({
    persistedModelId: isFreeZoneModelId(requestedModelId)
      ? requestedModelId
      : DEFAULT_FREE_ZONE_MODEL_ID,
    userId,
    characterId,
    catalog: snapshot.catalog,
    now,
    isOwnCard: true,
    loadFacts: () =>
      Promise.resolve({
        createdAt: null,
        vipValidUntil: null,
        lastVipGrantAt: null,
        manualFreeChat: [
          {
            grantedAt: now.toISOString(),
            startsAt: new Date(now.getTime() - 60_000).toISOString(),
            endsAt: new Date(now.getTime() + 60 * 60_000).toISOString(),
          },
        ],
      }),
  });
  if (!settled.usable) {
    log.biz.warn(
      {
        event: 'creator_test.model_unavailable',
        userId,
        reason: settled.replacement?.reason ?? 'not_free',
      },
      '试聊没有可用的畅聊模型'
    );
    throw new ConversationRepositoryError('creator_test_unavailable', '试聊畅聊模型不可用');
  }
  return buildFreeZoneResolvedModel({
    listed: settled.usable.listed,
    zone: settled.usable.snapshot,
    catalogSnapshot: snapshot,
    pricing: await getPricingConfig(),
    entitlement: { active: entitlement.active, validUntil: entitlement.valid_until },
  });
}

/** 用满上限换掉的那一轮，回复下轻提示一句；下架、关闭换掉的不提示 */
function limitSwitchOf(replacement: SelectionReplacement | null): FreeZoneLimitSwitch | null {
  if (replacement?.reason !== 'limit_reached') return null;
  return {
    from_name: replacement.fromName,
    to_name: replacement.toName,
    to_paid: replacement.toPaid,
    resets_at: replacement.resetsAt,
  };
}

/**
 * 选中的是畅聊免费模型时：可用就直接返回免费模型；不可用就按「同系列 → 随机 → 默认模型」
 * 换掉并写回，再按换后的模型继续。写回失败不阻断本轮（下一次打开面板还会再换）。
 */
async function resolveFreeZoneTurn(input: {
  userId: string;
  persistedModelId: string | null;
  characterId: string | null;
  snapshot: Awaited<ReturnType<typeof fetchModelCatalogSnapshot>>;
  entitlement: ResolvedModel['entitlement'];
  log: ReturnType<typeof createLogger>;
}): Promise<{
  model: ResolvedModel | null;
  persistedModelId: string | null;
  limitSwitch: FreeZoneLimitSwitch | null;
}> {
  // 只有选着免费模型或首次默认畅聊、且福利期外按身份开放时才会真的去读（注册时间、最近开通），同请求内复用。
  const loadFacts = createAccessFactsLoader({
    userId: input.userId,
    vipValidUntil: input.entitlement.validUntil,
  });
  const openForDefault =
    input.persistedModelId === null
      ? await isFreeZoneOpenForTurn({
          userId: input.userId,
          characterId: input.characterId,
          loadFacts,
        })
      : false;
  const settled = await settleFreeZoneSelection({
    persistedModelId:
      input.persistedModelId ?? (openForDefault ? DEFAULT_FREE_ZONE_MODEL_ID : null),
    userId: input.userId,
    characterId: input.characterId,
    catalog: input.snapshot.catalog,
    loadFacts,
    loadUsage: createFreeZoneUsageLoader(input.userId, { vipActive: input.entitlement.active }),
  });
  if (
    input.persistedModelId === null &&
    !settled.replacement &&
    settled.usable &&
    settled.modelId
  ) {
    try {
      await userSettings().correctSelectedModelId(input.userId, settled.modelId);
    } catch {
      // 首次默认畅聊写回失败不阻断本轮，后续目录接口会再写回。
    }
  }
  if (settled.replacement) {
    try {
      if (settled.modelId)
        await userSettings().correctSelectedModelId(input.userId, settled.modelId);
    } catch (err) {
      input.log.sys.error(
        { err, event: 'free_zone.selection_persist_failed', userId: input.userId },
        '畅聊模型替换后写回选择失败，本轮仍按替换后的模型生成'
      );
    }
    input.log.biz.info(
      {
        event: 'free_zone.selection_replaced',
        userId: input.userId,
        fromModelId: input.persistedModelId,
        toModelId: settled.modelId,
        reason: settled.replacement.reason,
        toPaid: settled.replacement.toPaid,
        vipActive: input.entitlement.active,
      },
      '畅聊模型不可用，本轮已替换'
    );
  }
  const limitSwitch = limitSwitchOf(settled.replacement);
  if (!settled.usable) return { model: null, persistedModelId: settled.modelId, limitSwitch };
  const model = buildFreeZoneResolvedModel({
    listed: settled.usable.listed,
    zone: settled.usable.snapshot,
    catalogSnapshot: input.snapshot,
    pricing: await getPricingConfig(),
    entitlement: input.entitlement,
  });
  // [EXP: 2026-12-10-premium-first5] [EXP: 2026-12-29-premium-first20]
  const effectiveModel = await applyPremiumFirst5Experiment({
    userId: input.userId,
    baseModel: model,
    catalogSnapshot: input.snapshot,
  });
  return {
    model: limitSwitch ? { ...effectiveModel, freeZoneSwitch: limitSwitch } : effectiveModel,
    persistedModelId: settled.modelId,
    limitSwitch,
  };
}
