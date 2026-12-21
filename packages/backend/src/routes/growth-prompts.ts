import { isEmailUser } from '../features/product-auth/types.js';
import type { FastifyInstance } from 'fastify';
import {
  fail,
  ok,
  RecordGrowthPromptEventRequestSchema,
  RecordReplyTourEventRequestSchema,
  vipCheckinBonusCredits,
  type GetGrowthPromptsData,
  type GrowthPrompt,
  type RecordGrowthPromptEventData,
  type RecordReplyTourEventData,
} from '@miniapp/shared';

import { requireProductAuth } from '../middleware/product-auth.js';
import { getOrCreateDbUserRecord, type MiniappDbUser } from '../lib/user.js';
import {
  readOfficialCommunityConfig,
  type OfficialCommunityConfig,
} from '../features/community/config.js';
import {
  isInCommunityByReceipts,
  readCommunityClaimFacts,
  type CommunityClaimFacts,
} from '../features/community/facts.js';
import {
  canShowAgain,
  isCommunityPromptEligible,
  pickCommunityPromptContext,
  pickVipPromptContext,
  PROMPT_AT_ROUNDS,
  promptCap,
  REPLY_TOUR,
  vipPromptCap,
  type PromptCap,
  type PromptState,
} from '../features/growth/prompt-rules.js';
import { evaluateFreeZoneAccess, type FreeZoneAccessResult } from '../features/free-zone/access.js';
import { readManualFreeChat } from '../features/free-zone/manual-grants.js';
import { fetchFreeZoneConfig } from '../features/free-zone/config.js';
import { resolveTrialHoursOverride } from '../features/free-zone/trial-hours-experiment.js';
import type { FreeZoneConfig } from '@miniapp/shared';
import { readVipStrategy } from '../platform/vip-strategy.js';
import { resolveFirstRechargeOffer } from '../features/payment/domain/first-recharge-experiment.js';
import { MiniappPaymentOrderRepository } from '../infrastructure/repositories/MiniappPaymentOrderRepository.js';
import { GrowthPromptRepository } from '../infrastructure/repositories/GrowthPromptRepository.js';
import {
  USER_MARK_KEYS,
  UserMarksRepository,
} from '../infrastructure/repositories/UserMarksRepository.js';
import { buildBioLinkPrompt, readBioLinkPromptCap } from '../features/bio-link/prompt.js';
import { buildVipRenewalPrompt, vipRenewalPromptCap } from '../features/vip/renewal-prompt.js';
import { requestLogger } from '../lib/logger.js';

const repository = new GrowthPromptRepository();
const marks = new UserMarksRepository();
const paymentOrders = new MiniappPaymentOrderRepository();

/** 后台回复一次性引导：只记"出现过"一次；其他事件只进日志看漏斗 */
function registerReplyTourRoute(app: FastifyInstance) {
  app.post(
    '/api/growth/reply-tour/events',
    { preHandler: [requireProductAuth] },
    async (request, reply) => {
      if (!request.user) return reply.status(401).send(fail('UNAUTHORIZED', 'Unauthorized'));
      const body = RecordReplyTourEventRequestSchema.safeParse(request.body);
      if (!body.success) return reply.status(400).send(fail('INVALID_REQUEST', '参数不正确'));
      const started = Date.now();
      const { event, step } = body.data;
      try {
        const user = await getOrCreateDbUserRecord(request.user);
        const recorded = event === 'shown';
        if (recorded) await marks.touch(user.id, USER_MARK_KEYS.replyTourShown);
        request.log.info(
          {
            event: 'growth.reply_tour.event',
            kind: 'biz',
            action: event,
            tour_step: step ?? null,
            recorded,
            duration_ms: Date.now() - started,
          },
          'reply tour event'
        );
        return reply.send(ok<RecordReplyTourEventData>({ recorded }));
      } catch (err) {
        request.log.warn(
          {
            err,
            event: 'growth.reply_tour.event_failed',
            kind: 'sys',
            action: event,
            tour_step: step ?? null,
            duration_ms: Date.now() - started,
          },
          'reply tour event failed'
        );
        return reply.status(503).send(fail('GROWTH_PROMPTS_UNAVAILABLE', '暂时无法记录'));
      }
    }
  );
}

interface PromptFacts {
  config: FreeZoneConfig;
  community: OfficialCommunityConfig;
  /** 社群没配置时为 null（不弹进群） */
  claim: CommunityClaimFacts | null;
  inGroup: boolean;
  /** 畅聊按身份开放没开时为 null */
  access: FreeZoneAccessResult | null;
}

function isCommunityConfigured(community: OfficialCommunityConfig): boolean {
  return community.enabled && Boolean(community.chatId && community.startedAt);
}

/**
 * 进群与 VIP 弹窗共用的事实：畅聊开放判定（含进群畅聊）、领奖与在群事实。
 * 开通记录不读：会员不弹 VIP，进群的「体验刚结束」场景也不给会员，用不到开通礼。
 */
async function readPromptFacts(input: {
  user: MiniappDbUser;
  telegramUserId: string | null;
  vipValidUntil: string | null;
  now: Date;
}): Promise<PromptFacts> {
  const [config, community] = await Promise.all([
    fetchFreeZoneConfig(),
    readOfficialCommunityConfig(),
  ]);
  const configured = isCommunityConfigured(community) && Boolean(input.telegramUserId);
  const accessActive = config.enabled && config.access.enabled;
  const [[claim, inGroup], trialHoursOverride, manualFreeChat] = await Promise.all([
    configured
      ? Promise.all([
          readCommunityClaimFacts(input.user.id, input.telegramUserId!, community.chatId),
          isInCommunityByReceipts(input.telegramUserId!, community.chatId),
        ])
      : Promise.resolve<[CommunityClaimFacts | null, boolean]>([null, false]),
    accessActive
      ? resolveTrialHoursOverride(input.user.id, input.user.created_at, {
          nowMs: input.now.getTime(),
        })
      : Promise.resolve(null),
    // 运营手动延长的畅聊只影响弹窗时机，读不到按没有处理，不拖垮弹窗接口。
    accessActive
      ? readManualFreeChat(input.user.id, input.now.getTime()).catch(() => [])
      : Promise.resolve([]),
  ]);
  const access = accessActive
    ? evaluateFreeZoneAccess({
        config,
        now: input.now,
        facts: {
          createdAt: input.user.created_at,
          vipValidUntil: input.vipValidUntil,
          lastVipGrantAt: null,
          communityFreeChat: claim?.freeChat ?? null,
          manualFreeChat,
          trialHoursOverride,
        },
      })
    : null;
  return { config, community, claim, inGroup, access };
}

/** 进群弹窗：资格满足时按场景给出；体验刚结束的要等被切到付费的那一轮写完。 */
function buildCommunityPrompt(
  facts: PromptFacts,
  state: PromptState | undefined,
  totalRounds: number,
  nowMs: number
): GrowthPrompt | null {
  const { claim, community } = facts;
  if (!claim) return null;
  const eligible = isCommunityPromptEligible({
    configured: true,
    claimed: Boolean(claim.grantedAt),
    excluded: claim.excluded,
    inGroup: facts.inGroup,
  });
  if (!eligible) return null;
  const picked = pickCommunityPromptContext({ access: facts.access, state, nowMs });
  if (!picked) return null;
  return {
    kind: 'community',
    context: picked.context,
    at_rounds: picked.context === 'trial_ended' ? totalRounds + 1 : PROMPT_AT_ROUNDS.community,
    reward_days: facts.config.access.community_days,
    telegram_url: community.url,
    fallback_handle: community.handle,
  };
}

/** VIP 弹窗跟着畅聊按身份开放走：先判场景（刚结束 / 畅聊日），再看频次。 */
async function buildVipPrompt(input: {
  facts: PromptFacts;
  user: MiniappDbUser;
  state: PromptState | undefined;
  nowMs: number;
}): Promise<{ prompt: GrowthPrompt | null; context: string | null }> {
  const { access, config } = input.facts;
  if (!access) return { prompt: null, context: null };
  const strategy = await readVipStrategy();
  const picked = pickVipPromptContext({
    purchaseEnabled: strategy.purchaseEnabled,
    access,
    state: input.state,
    nowMs: input.nowMs,
  });
  if (!picked) return { prompt: null, context: null };
  if (!canShowAgain(input.state, vipPromptCap(input.state, config.access.prompt), input.nowMs)) {
    return { prompt: null, context: picked.context };
  }
  const plan = strategy.plans.month;
  const totalRounds = Number(input.user.total_round) || 0;
  let firstRechargeCta: { price_cents: number; total_credits: number } | undefined;
  if (picked.context === 'trial_ended' && input.user.id && input.user.created_at) {
    try {
      const offer = await resolveFirstRechargeOffer({
        userId: input.user.id,
        createdAt: input.user.created_at,
        hasCompletedOrder: () => paymentOrders.hasCompletedOrderForUser(input.user.id),
        nowMs: input.nowMs,
      });
      if (offer) {
        firstRechargeCta = {
          price_cents: offer.plan.price_cents,
          total_credits: offer.plan.credits_amount + offer.plan.bonus_credits,
        };
      }
    } catch {
      firstRechargeCta = undefined;
    }
  }
  return {
    context: picked.context,
    prompt: {
      kind: 'vip',
      // 「刚结束」要等用户被切到付费、完成一轮之后再弹；畅聊日一打开就弹。
      at_rounds: picked.afterNextRound ? totalRounds + 1 : 0,
      price_cents: plan.price_cents,
      duration_days: plan.duration_days,
      bonus_credits: plan.bonus_credits + (plan.bonus_main_credits ?? 0),
      bonus_main_credits: plan.bonus_main_credits ?? 0,
      checkin_daily_credits: vipCheckinBonusCredits({ config: strategy.checkin, vipActive: true }),
      context: picked.context,
      welcome_days: config.access.vip_welcome_days,
      vip_day: { ...config.access.vip_weekly },
      ...(firstRechargeCta ? { first_recharge_cta: firstRechargeCta } : {}),
    },
  };
}

/** 展示事件的上限：VIP 按当前次数与频次参数；进群按此刻场景（体验刚结束只放行一次）。 */
async function shownCap(
  kind: GrowthPrompt['kind'],
  user: MiniappDbUser,
  telegramUserId: string | null,
  nowMs: number
): Promise<PromptCap> {
  if (kind === 'bio_link') return readBioLinkPromptCap();
  const states = await repository.readStates(user.id);
  if (kind === 'vip_renewal') return vipRenewalPromptCap(states.get('vip_renewal'), nowMs);
  if (kind === 'vip') {
    const config = await fetchFreeZoneConfig();
    return vipPromptCap(states.get('vip'), config.access.prompt);
  }
  const payment = await repository.readPaymentFacts(user.id);
  const facts = await readPromptFacts({
    user,
    telegramUserId,
    vipValidUntil: payment.vipValidUntil,
    now: new Date(nowMs),
  });
  const picked = pickCommunityPromptContext({
    access: facts.access,
    state: states.get('community'),
    nowMs,
  });
  return picked?.cap ?? promptCap('community');
}

/** 增长弹窗资格：进群 / VIP / 简介挂链接，按此刻事实现算。 */
function registerPromptsReadRoute(app: FastifyInstance) {
  app.get('/api/growth/prompts', { preHandler: [requireProductAuth] }, async (request, reply) => {
    if (!request.user) return reply.status(401).send(fail('UNAUTHORIZED', 'Unauthorized'));
    const started = Date.now();
    try {
      const user = await getOrCreateDbUserRecord(request.user);
      const [states, payment, replyTourMark] = await Promise.all([
        repository.readStates(user.id),
        repository.readPaymentFacts(user.id),
        marks.readOne(user.id, USER_MARK_KEYS.replyTourShown),
      ]);
      const replyTour = replyTourMark?.count
        ? null
        : { at_rounds: REPLY_TOUR.atRounds, wait_ms: REPLY_TOUR.waitMs };
      const telegramUserId = isEmailUser(request.user) ? null : String(request.user.id);
      // 简介弹窗与进群/VIP 并行读；它是附加项，读失败按不弹处理，不拖垮整个接口。
      const bioLinkPending = buildBioLinkPrompt({
        user,
        telegramUserId,
        state: states.get('bio_link'),
        nowMs: started,
      }).catch((err: unknown) => {
        request.log.warn(
          { err, event: 'growth.prompts.bio_link_failed' },
          'bio link prompt skipped'
        );
        return null;
      });
      const facts = await readPromptFacts({
        user,
        telegramUserId,
        vipValidUntil: payment.vipValidUntil,
        now: new Date(started),
      });
      const community = buildCommunityPrompt(
        facts,
        states.get('community'),
        Number(user.total_round) || 0,
        started
      );
      const [vip, renewal] = await Promise.all([
        buildVipPrompt({ facts, user, state: states.get('vip'), nowMs: started }),
        buildVipRenewalPrompt({
          userId: user.id,
          vipValidUntil: payment.vipValidUntil,
          state: states.get('vip_renewal'),
          nowMs: started,
          log: requestLogger(request.log, 'vip'),
        }),
      ]);
      const bioLink = await bioLinkPending;
      // 临期续费只给有效会员，和只给非会员的 VIP 弹窗互斥；排最前（打开就弹）。
      const prompts = [renewal.prompt, community, vip.prompt, bioLink].filter(
        (prompt): prompt is GrowthPrompt => prompt !== null
      );
      request.log.info(
        {
          event: 'growth.prompts.read',
          community_prompt: prompts.some((prompt) => prompt.kind === 'community'),
          community_context: community?.kind === 'community' ? community.context : null,
          vip_prompt: prompts.some((prompt) => prompt.kind === 'vip'),
          // 有场景但被频次挡住时也记下来，方便看弹窗为什么没出
          vip_context: vip.context,
          vip_renewal_prompt: renewal.prompt !== null,
          vip_renewal_phase: renewal.phase,
          bio_link_prompt: bioLink !== null,
          reply_tour_prompt: replyTour !== null,
          duration_ms: Date.now() - started,
        },
        'growth prompts read'
      );
      return reply.header('Cache-Control', 'private, no-store').send(
        ok<GetGrowthPromptsData>({
          total_rounds: Number(user.total_round) || 0,
          prompts,
          reply_tour: replyTour,
        })
      );
    } catch (err) {
      request.log.warn(
        { err, event: 'growth.prompts.read_failed', duration_ms: Date.now() - started },
        'growth prompts unavailable'
      );
      return reply.status(503).send(fail('GROWTH_PROMPTS_UNAVAILABLE', '暂时无法读取'));
    }
  });
}

export default async function growthPromptRoutes(app: FastifyInstance) {
  registerReplyTourRoute(app);
  registerPromptsReadRoute(app);

  app.post(
    '/api/growth/prompts/events',
    { preHandler: [requireProductAuth] },
    async (request, reply) => {
      if (!request.user) return reply.status(401).send(fail('UNAUTHORIZED', 'Unauthorized'));
      const body = RecordGrowthPromptEventRequestSchema.safeParse(request.body);
      if (!body.success) return reply.status(400).send(fail('INVALID_REQUEST', '参数不正确'));
      const started = Date.now();
      const { kind, event } = body.data;
      try {
        const user = await getOrCreateDbUserRecord(request.user);
        // 展示时按此刻场景现算上限：VIP 按次数换冷却期，进群的「体验刚结束」只放行一次。
        const telegramUserId = isEmailUser(request.user) ? null : String(request.user.id);
        const cap =
          event === 'shown' ? await shownCap(kind, user, telegramUserId, started) : promptCap(kind);
        const recorded = await repository.recordEvent(user.id, kind, event, cap);
        request.log.info(
          {
            event: 'growth.prompt.event',
            kind: 'biz',
            prompt_kind: kind,
            action: event,
            recorded,
            duration_ms: Date.now() - started,
          },
          'growth prompt event'
        );
        return reply.send(ok<RecordGrowthPromptEventData>({ recorded }));
      } catch (err) {
        request.log.warn(
          {
            err,
            event: 'growth.prompt.event_failed',
            kind: 'sys',
            prompt_kind: kind,
            action: event,
          },
          'growth prompt event failed'
        );
        return reply.status(503).send(fail('GROWTH_PROMPTS_UNAVAILABLE', '暂时无法记录'));
      }
    }
  );
}
