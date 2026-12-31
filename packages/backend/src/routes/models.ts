import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  fail,
  GetModelCatalogQuerySchema,
  isFreeZoneModelId,
  LlmModelProviderSchema,
  ok,
  resolveEnabledCatalogModel,
  SelectModelRequestSchema,
} from '@miniapp/shared';
import type {
  CardFormat,
  GetModelCatalogData,
  ModelCatalog,
  ModelCatalogTierKey,
  OpenRouterModelDirectory,
  ProviderModelDirectory,
  SelectModelData,
} from '@miniapp/shared';
import { fetchModelCatalogSnapshot, getPricingConfig } from '../platform/model-tiers.js';
import { readVipStrategy } from '../platform/vip-strategy.js';
import { requireProductAuth } from '../middleware/product-auth.js';
import { openRouterModelsClient } from '../platform/openrouter-models.js';
import { getProviderModelDirectory } from '../platform/model-provider-directory.js';
import { getOrCreateDbUser } from '../lib/user.js';
import { requestLogger } from '../lib/logger.js';
import { MiniappUserSettingsRepository } from '../infrastructure/repositories/MiniappUserSettingsRepository.js';
import { MiniappWalletRepository } from '../infrastructure/repositories/MiniappWalletRepository.js';
import { VipStatusService } from '../features/vip/vip-status.js';
import {
  getCharacterCreator,
  isCreatorSelfDiscount,
} from '../features/generation/billing/creator-billing.js';
import { canUseCharacter } from '../features/creator/access.js';
import {
  createAccessFactsLoader,
  type AccessFactsLoader,
} from '../features/free-zone/access-facts.js';
import {
  resolveCatalogFreeZone,
  resolveFreeZoneSelection,
} from '../features/free-zone/selection.js';
import { readCardFormat } from '../features/advanced-chat/repository.js';
import { modelsForCard } from '../features/generation/world-card-models.js';
import { freeModelUpstream } from '../features/free-zone/zone-view.js';
import { createFreeZoneUsageLoader } from '../features/free-zone/usage-limit.js';
import {
  coverageForTextWallet,
  presentTextModelCatalog,
  quoteAcceptedTextUsage,
  resolveTextModelSelection,
  type TextWalletDenial,
} from '../features/generation/billing/text-billing.js';

/** 作者编辑大世界卡时可能还没有角色编号，直接说明是哪种卡 */
const CatalogQuerySchema = GetModelCatalogQuerySchema.extend({
  card_format: z.literal('advanced').optional(),
});

export default async function modelsRoutes(app: FastifyInstance) {
  const settings = new MiniappUserSettingsRepository();
  const wallets = new MiniappWalletRepository();
  const vip = new VipStatusService();

  /** 切到付费模型前先看可用钱包够不够这一档的实扣；不够返回拒绝原因。 */
  async function paidSelectionWalletBlock(input: {
    userId: string;
    characterId: string | undefined;
    entitlement: Awaited<ReturnType<VipStatusService['getStatus']>>;
    modelId: string;
    tier: ModelCatalogTierKey | null;
    log: ReturnType<typeof requestLogger>;
  }): Promise<{ code: TextWalletDenial; message: string } | null> {
    const quotedTier = input.tier ?? 'standard';
    const [wallet, pricing, strategy, creator] = await Promise.all([
      wallets.getOrCreate(input.userId),
      getPricingConfig(),
      readVipStrategy(),
      getCharacterCreator(input.characterId ?? null),
    ]);
    const quote = quoteAcceptedTextUsage({
      originalCredits: pricing.fixedDeduction[quotedTier],
      tier: quotedTier,
      isVip: input.entitlement.active,
      isFreeRound: false,
      vipValidUntil: input.entitlement.valid_until,
      discountRate: strategy.discountRate,
      discountConfigVersion: strategy.discountVersion,
      creatorSelf: isCreatorSelfDiscount(creator, input.userId),
    });
    const coverage = coverageForTextWallet({
      policy: quote.wallet_policy,
      payableCredits: quote.payable_credits,
      mainCredits: wallet.main_credits,
      bonusCredits: wallet.bonus_credits,
    });
    if (coverage.ok) return null;
    input.log.biz.info(
      {
        event: 'models.select.wallet_blocked',
        userId: input.userId,
        modelId: input.modelId,
        tier: input.tier,
        policy: quote.wallet_policy,
        code: coverage.code,
        available: coverage.available,
        required: quote.payable_credits,
      },
      '模型切换被可用钱包拒绝'
    );
    return {
      code: coverage.code,
      message: '星尘余额不足，请先充值后再切换付费模型',
    };
  }

  registerOpenRouterDirectory(app);

  registerProviderDirectory(app);

  registerModelCatalog(app, { settings, wallets, vip, paidSelectionWalletBlock });

  registerModelSelection(app, { settings, wallets, vip, paidSelectionWalletBlock });
}

type PaidWalletBlock = (input: {
  userId: string;
  characterId: string | undefined;
  entitlement: Awaited<ReturnType<VipStatusService['getStatus']>>;
  modelId: string;
  tier: ModelCatalogTierKey | null;
  log: ReturnType<typeof requestLogger>;
}) => Promise<{ code: TextWalletDenial; message: string } | null>;
type ModelDeps = {
  settings: MiniappUserSettingsRepository;
  wallets: MiniappWalletRepository;
  vip: VipStatusService;
  paidSelectionWalletBlock: PaidWalletBlock;
};

function registerOpenRouterDirectory(app: FastifyInstance) {
  app.get('/api/platform/openrouter/models', async (request, reply) => {
    const query = request.query as { refresh?: string };
    const forceRefresh = query.refresh === '1';
    const directory = await openRouterModelsClient.getModels({ forceRefresh });
    reply.header(
      'Cache-Control',
      forceRefresh ? 'no-store' : 'public, max-age=300, stale-while-revalidate=900'
    );
    return reply.send(ok<OpenRouterModelDirectory>(directory));
  });
}

function registerProviderDirectory(app: FastifyInstance) {
  app.get('/api/platform/model-providers/:provider/models', async (request, reply) => {
    const params = request.params as { provider?: string };
    const parsedProvider = LlmModelProviderSchema.safeParse(params.provider);
    if (!parsedProvider.success) {
      return reply.status(400).send(fail('INVALID_PROVIDER', 'Unsupported model provider'));
    }

    const query = request.query as { refresh?: string };
    const forceRefresh = query.refresh === '1';
    const directory = await getProviderModelDirectory(parsedProvider.data, { forceRefresh });
    reply.header(
      'Cache-Control',
      forceRefresh ? 'no-store' : 'public, max-age=300, stale-while-revalidate=900'
    );
    return reply.send(ok<ProviderModelDirectory>(directory));
  });
}

/** 选着的模型用不了、已换成别的：写回去。写不上不影响这次返回，下次打开还会再换。 */
async function saveCorrectedModel(
  settings: MiniappUserSettingsRepository,
  log: ReturnType<typeof requestLogger>,
  change: { userId: string; fromModelId: string | null; toModelId: string; vipFallback: boolean }
) {
  const { userId, fromModelId, toModelId, vipFallback } = change;
  if (fromModelId === toModelId) return;
  try {
    await settings.correctSelectedModelId(userId, toModelId);
    if (vipFallback) {
      log.biz.info(
        { event: 'models.config.vip_fallback', userId, fromModelId, toModelId },
        'VIP 已失效，模型目录回落轻量'
      );
    }
  } catch (err) {
    log.sys.error(
      { err, event: 'models.config.persist_failed', userId, toModelId },
      '回落轻量模型后写回选择失败'
    );
  }
}

const cardFormatOf = (characterId: string | undefined): Promise<CardFormat> =>
  characterId ? readCardFormat(characterId) : Promise.resolve('simple');

function registerModelCatalog(app: FastifyInstance, deps: ModelDeps) {
  const { settings, wallets, vip, paidSelectionWalletBlock } = deps;
  app.get('/api/v1/models/config', { preHandler: [requireProductAuth] }, async (request, reply) => {
    if (!request.user) return reply.status(401).send(fail('UNAUTHORIZED', 'Unauthorized'));

    const query = CatalogQuerySchema.safeParse(request.query);
    if (!query.success) return reply.status(400).send(fail('INVALID_CHARACTER', '请选择有效角色'));
    const log = requestLogger(request.log, 'models');
    const dbUser = await getOrCreateDbUser(request.user);
    const characterId = query.data.character_id;
    const [canUse, snapshot, userSettings, entitlement, pricing, strategy, creator, cardFormat] =
      await Promise.all([
        characterId ? canUseCharacter(dbUser.id, characterId) : Promise.resolve(true),
        fetchModelCatalogSnapshot(),
        settings.getOrCreate(dbUser.id, request.user),
        vip.getStatus(dbUser.id, log),
        getPricingConfig(),
        readVipStrategy(),
        getCharacterCreator(characterId ?? null),
        query.data.card_format ?? cardFormatOf(characterId),
      ]);
    if (!canUse) return reply.status(404).send(fail('CHARACTER_NOT_FOUND', '角色不可用'));
    const { catalog, selectedModelId, swapped } = modelsForCard(
      snapshot.catalog,
      cardFormat,
      userSettings.selected_model_id
    );
    // 畅聊「仅限自创」只看是不是作者；自用折扣还要卡在大厅公开。
    const isOwnCard = creator?.ownerUserId === dbUser.id;
    const freeZone = await resolveCatalogFreeZone({
      userId: dbUser.id,
      characterId: characterId ?? null,
      settingsModelId: selectedModelId,
      catalog,
      isOwnCard,
      pricing: pricing.fixedDeduction,
      loadFacts: createAccessFactsLoader({
        userId: dbUser.id,
        createdAt: dbUser.created_at,
        vipValidUntil: entitlement.valid_until,
      }),
      loadUsage: createFreeZoneUsageLoader(dbUser.id, { vipActive: entitlement.active }),
    });
    const selection = resolveTextModelSelection({
      catalog,
      persistedModelId: freeZone.usable ? null : freeZone.modelId,
      vipActive: entitlement.active,
    });
    const catalogModel = resolveEnabledCatalogModel(catalog, selection.modelId);
    // 畅聊免费模型不在付费目录的档位里，选中时按它自己的上游返回。
    const freeUpstream = freeZone.usable ? freeModelUpstream(freeZone.usable) : null;
    const selectedModel =
      freeZone.usable && freeUpstream
        ? {
            id: freeZone.usable.candidate.id,
            openrouter_model_id: freeUpstream.providerModelId,
            provider: freeUpstream.provider,
            provider_model_id: freeUpstream.providerModelId,
          }
        : catalogModel;
    if (freeZone.replacement) {
      log.biz.info(
        {
          event: 'models.config.free_zone_replaced',
          userId: dbUser.id,
          fromModelId: userSettings.selected_model_id,
          toModelId: selectedModel.id,
          reason: freeZone.replacement.reason,
        },
        '畅聊模型不可用，已自动替换'
      );
    }

    if (!swapped)
      await saveCorrectedModel(settings, log, {
        userId: dbUser.id,
        fromModelId: userSettings.selected_model_id,
        toModelId: selectedModel.id,
        vipFallback: selection.vipFallback,
      });

    reply.header('Cache-Control', 'private, no-cache');
    return reply.send(
      ok<GetModelCatalogData>({
        catalog: presentTextModelCatalog({
          catalog,
          pricing: pricing.fixedDeduction,
          vip: entitlement,
          discountRate: strategy.discountRate,
          creatorSelf: isCreatorSelfDiscount(creator, dbUser.id),
        }),
        selected_model_id: selectedModel.id,
        selected_openrouter_model_id: selectedModel.openrouter_model_id,
        selected_provider: selectedModel.provider,
        selected_provider_model_id: selectedModel.provider_model_id,
        catalog_version: snapshot.version,
        vip_status: {
          active: entitlement.active,
          remaining_days: entitlement.remaining_days,
          valid_until: entitlement.valid_until,
        },
        free_zone: freeZone.view,
      })
    );
  });
}

function registerModelSelection(
  app: FastifyInstance,
  { settings, wallets, vip, paidSelectionWalletBlock }: ModelDeps
) {
  app.post(
    '/api/v1/models/select',
    { preHandler: [requireProductAuth] },
    async (request, reply) => {
      if (!request.user) return reply.status(401).send(fail('UNAUTHORIZED', 'Unauthorized'));

      const parsed = SelectModelRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send(fail('INVALID_MODEL', '请选择有效模型'));
      }

      const log = requestLogger(request.log, 'models');
      const [snapshot, dbUser] = await Promise.all([
        fetchModelCatalogSnapshot(),
        getOrCreateDbUser(request.user),
      ]);
      const characterId = parsed.data.character_id;
      if (characterId && !(await canUseCharacter(dbUser.id, characterId))) {
        return reply.status(404).send(fail('CHARACTER_NOT_FOUND', '角色不可用'));
      }
      if (isFreeZoneModelId(parsed.data.model_id)) {
        // 会员状态只在需要时读一次：开放判断和用量上限共用
        let vipStatus: ReturnType<typeof vip.getStatus> | undefined;
        const readVip = () => (vipStatus ??= vip.getStatus(dbUser.id, log));
        return await selectFreeZoneModel({
          modelId: parsed.data.model_id,
          catalog: snapshot.catalog,
          characterId,
          reply,
          request,
          userId: dbUser.id,
          log,
          settings,
          // 福利期外要按身份判断能不能选；会员到期时间只在需要时才读。
          loadFacts: async () =>
            createAccessFactsLoader({
              userId: dbUser.id,
              createdAt: dbUser.created_at,
              vipValidUntil: (await readVip()).valid_until,
            })(),
          readVipActive: async () => (await readVip()).active,
        });
      }
      // 仅模型目录解析失败属于 409 MODEL_UNAVAILABLE；数据库/依赖异常不得吞成 409，须走 5xx 暴露故障。
      let selectedModel: ReturnType<typeof resolveEnabledCatalogModel>;
      try {
        const { catalog } = modelsForCard(snapshot.catalog, await cardFormatOf(characterId), null);
        selectedModel = resolveEnabledCatalogModel(catalog, parsed.data.model_id);
      } catch (error) {
        log.sys.warn(
          { event: 'models.select.unavailable', err: error, modelId: parsed.data.model_id },
          'unavailable model selection'
        );
        return reply.status(409).send(fail('MODEL_UNAVAILABLE', '这个模型暂时用不了'));
      }
      const selectedTier =
        snapshot.catalog.tiers.find((tier) =>
          tier.models.some((model) => model.id === selectedModel.id)
        )?.tier ?? null;
      const entitlement = await vip.getStatus(dbUser.id, log);
      const selection = resolveTextModelSelection({
        catalog: snapshot.catalog,
        persistedModelId: selectedModel.id,
        vipActive: entitlement.active,
      });
      if (selection.vipFallback || selection.modelId !== selectedModel.id) {
        log.biz.info(
          {
            event: 'models.select.vip_required',
            userId: dbUser.id,
            modelId: selectedModel.id,
            tier: selectedTier,
          },
          '标准或旗舰模型需要有效 VIP'
        );
        return reply.status(403).send(fail('VIP_REQUIRED', '标准/旗舰模型需要有效 VIP'));
      }

      const blocked = await paidSelectionWalletBlock({
        userId: dbUser.id,
        characterId,
        entitlement,
        modelId: selectedModel.id,
        tier: selectedTier,
        log,
      });
      if (blocked) return reply.status(402).send(fail(blocked.code, blocked.message));

      await settings.setSelectedModelId(dbUser.id, request.user, selectedModel.id);
      log.biz.info(
        {
          event: 'models.select.done',
          userId: dbUser.id,
          modelId: selectedModel.id,
          provider: selectedModel.provider,
          model: selectedModel.provider_model_id,
        },
        '用户切换模型'
      );
      return reply.send(
        ok<SelectModelData>({
          model_id: selectedModel.id,
          openrouter_model_id: selectedModel.openrouter_model_id,
          provider: selectedModel.provider,
          provider_model_id: selectedModel.provider_model_id,
        })
      );
    }
  );
}

/**
 * 选畅聊免费模型：只看此刻对这个用户、这张卡开不开放，不查钱包（应扣 0）。
 */
async function selectFreeZoneModel(input: {
  modelId: string;
  catalog: ModelCatalog;
  characterId: string | undefined;
  userId: string;
  request: FastifyRequest;
  reply: FastifyReply;
  log: ReturnType<typeof requestLogger>;
  settings: MiniappUserSettingsRepository;
  loadFacts: AccessFactsLoader;
  readVipActive: () => Promise<boolean>;
}) {
  const { reply, log, userId, settings } = input;
  const decision = await resolveFreeZoneSelection({
    persistedModelId: input.modelId,
    userId,
    characterId: input.characterId ?? null,
    catalog: input.catalog,
    loadFacts: input.loadFacts,
    // 只在要查用量时才读会员（同请求内只读一次）
    loadUsage: async (snapshot) =>
      createFreeZoneUsageLoader(userId, { vipActive: await input.readVipActive() })(snapshot),
  });
  if (decision?.kind === 'replaced' && decision.replacement.reason === 'limit_reached') {
    const vipActive = await input.readVipActive();
    log.biz.info(
      { event: 'models.select.free_zone_limit_reached', userId, modelId: input.modelId, vipActive },
      '畅聊模型 24 小时用满了'
    );
    return reply
      .status(409)
      .send(fail('FREE_ZONE_LIMIT_REACHED', '这个模型 24 小时内的免费次数用完了，先换一个吧'));
  }
  if (decision?.kind !== 'usable' || !input.request.user) {
    log.biz.info(
      { event: 'models.select.free_zone_unavailable', userId, modelId: input.modelId },
      '畅聊模型此刻不可用'
    );
    return reply.status(409).send(fail('FREE_ZONE_UNAVAILABLE', '畅聊模型暂未开放'));
  }
  const { candidate } = decision.listed;
  const upstream = freeModelUpstream(decision.listed);
  await settings.setSelectedModelId(userId, input.request.user, candidate.id);
  log.biz.info(
    {
      event: 'models.select.done',
      userId,
      modelId: candidate.id,
      provider: upstream.provider,
      model: upstream.providerModelId,
      freeZone: true,
    },
    '用户切换模型'
  );
  return reply.send(
    ok<SelectModelData>({
      model_id: candidate.id,
      openrouter_model_id: upstream.providerModelId,
      provider: upstream.provider,
      provider_model_id: upstream.providerModelId,
    })
  );
}
