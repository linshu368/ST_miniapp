import {
  isPreviewGuest,
  previewGuest,
  previewTelegramHandoff,
  productAuthFixture,
} from './product-auth.js';
import { createServer, type ServerResponse } from 'node:http';
import { walletSpendingFixture } from './wallet-spending.js';
import { plazaFeedFixture } from './plaza-feed.js';
import type { InviteBindData } from '@miniapp/shared';
import { createBioLinkFixture } from './bio-link.js';
import { collectingBounty, createWishBountyFixture } from './wish-bounty.js';
import { createChatFeedbackFixture } from './chat-feedback.js';
import { createChatFolderFixture, makeFolderSessionSamples } from './chat-folders.js';
import { createGrowthPromptFixture } from './growth-prompts.js';
import { createPaymentFlowFixture, PaymentFlowFailure } from './payment-flow.js';
import { isVipRenewalScenario, vipRenewalFixture } from './vip-renewal.js';
import { createMessageCenterFixture } from './message-center.js';
import { createFeedbackCampaignFixture } from './feedback-campaigns.js';
import { createNovelFixture, NOVEL_LOCKED, NOVEL_NOT_FOUND } from './novels.js';
import { ChatImageFailure, createChatImageFixture, isChatImageScenario } from './chat-image.js';
import { createChatToolsFixture } from './chat-tools.js';
import {
  ContinuationFailure,
  continuationTurnCount,
  createContinuationFixture,
  isContinuationScenario,
  nameSharerInLastTurn,
} from './continuations.js';
import { createPlayerAssistantFixture } from './player-assistant.js';
import { handleCustomReplyStyles } from './custom-reply-styles.js';
import { createMemoryPanelFixture, MemoryPanelFailure } from './memory-panel.js';
import {
  createCreatorTestFixture,
  CreatorTestFailure,
  isCreatorTestScenario,
} from './creator-test-chat.js';
import { AdvancedCardFailure, createAdvancedCardFixture } from './advanced-card.js';
import { createCardModFixture } from './card-mods.js';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import {
  CharacterWishQuerySchema,
  AllocateCharacterWishBountySchema,
  CreateCharacterWishSchema,
  SupportCharacterWishSchema,
  RespondCharacterWishSchema,
  type CharacterWish,
  type CharacterWishCard,
  type NotificationItem,
  LobbyRecommendationRequestSchema,
  PublicLobbyHeadIdsSchema,
  LobbyRecommendationExposuresSchema,
  type LobbyRecommendationData,
  CreatorAnalyticsQuerySchema,
  CreateCreatorCharacterSchema,
  SaveCreatorCharacterSchema,
  PublishCreatorCharacterSchema,
  SetCreatorVisibilitySchema,
  CreatorCoverRequestSchema,
  CreatorPolishRequestSchema,
  CreatorAiReviewResultSchema,
  CREATOR_REVIEW_REJECTED_CODE,
  CREATOR_REVIEW_UNAVAILABLE_CODE,
  CREATOR_PRESET_IDS,
  emptyCharacterDraft,
  creatorPublishMissingFields,
  STATUS_BAR_EXAMPLES,
  type CreatorCharacter,
  type CreatorCoverAsset,
  CreateCharacterCommentSchema,
  ForkConversationRequestSchema,
  SetMessageLikeRequestSchema,
  ChangeChatMessageRequestSchema,
  splitEditableReply,
  ReportCharacterCommentSchema,
  SetCharacterLikeSchema,
  getNextDailyCheckinAt,
  type CharacterComment,
  type CharacterSocial,
  type GetCharacterSocialData,
  type GetCharacterSocialsData,
  type GetCharacterCommentsData,
  type CreateCharacterCommentData,
  ImagePlazaConversationSchema,
  ImagePlazaQuoteRequestSchema,
  PatchGenerationConfigRequestSchema,
  PatchUserSettingsRequestSchema,
  UserOnboardingSchema,
  SelectModelRequestSchema,
  SubmitImagePlazaAttemptRequestSchema,
  SubmitVideoPlazaAttemptRequestSchema,
  VideoPlazaQuoteRequestSchema,
  type ChatMessage,
  type ChatSession,
  type UpdateConversationRequest,
  type UpdateConversationData,
  type DeleteConversationData,
  type ConversationStreamEvent,
  type ImagePlazaAttempt,
  type VideoPlazaAttempt,
  type VideoPlazaQuoteRequest,
} from '@miniapp/shared';
import {
  IDS,
  publicCreatorFixture,
  WISH_IDS,
  EDIT_REPLY_PANELS,
  isScenario,
  later,
  makeData,
  makeChatSessionSamples,
  useSurplusPreviewCatalog,
  selectPreviewModel,
  scenarios,
  stamp,
  voiceConfig,
  type Scenario,
} from './data.js';

import { makeCreatorAnalytics } from './creator-analytics.js';
import {
  applyFreeZoneScenario,
  FREE_ZONE_KEEPS_THINKING_ID,
  selectFreeZonePreviewModel,
} from './free-zone.js';
import { lobbyCardsById, lobbyDirectory } from './lobby-directory.js';
import { lobbyWorldCards } from './lobby-worlds.js';

const HOST = '127.0.0.1';
export const PREVIEW_PROTOCOL = 'st-miniapp-ui-v1';

/** One state per local environment; the runner is deliberately serial. No production proxy. */
export function createPreviewServer(apiPort: number, appPort: number) {
  const api = `http://${HOST}:${apiPort}`;
  const app = `http://${HOST}:${appPort}`;
  let data = makeData(api);
  let scenario: Scenario = 'standard';
  let onboardingRounds = 0;
  let lobbyCurrent: LobbyRecommendationData | null = null;
  let lobbyPrevious: LobbyRecommendationData | null = null;
  let lobbyBatchCount = 0;
  let lobbyClockOffset = 0;
  let lobbyFailureDelivered = false;
  const lobbyActions: { action: string; request_id: string; expected_batch_id?: string | null }[] =
    [];
  const lobbyExposures = new Map<
    string,
    { batch_id: string; character_id: string; seen_at: string }
  >();
  const lobbyNow = () => Date.now() + lobbyClockOffset;
  const lobbyEnabled = () => scenario.startsWith('lobby-rotation');
  const lobbyDisabled: LobbyRecommendationData = {
    enabled: false,
    degraded: false,
    batch_id: null,
    generated_at: null,
    expires_at: null,
    character_ids: [],
    head_ids: [],
    previous_batch_id: null,
  };
  const creatorOwner = '70000000-0000-4000-8000-000000000001';
  const creatorCards = new Map<string, CreatorCharacter>();
  const deletedCreatorCards = new Set<string>();
  const creatorCovers = new Map<string, CreatorCoverAsset>();
  const wishes = new Map<string, CharacterWish>();
  const wishCards = new Map<string, Set<string>>();
  const withdrawnWishes = new Set<string>();
  const wishNotifications = new Map<string, NotificationItem>();
  let wishFailureDelivered = false;
  let wishLinkFailureDelivered = false;
  const wishBounty = createWishBountyFixture();
  function visibleWishCards(wishId: string): CharacterWishCard[] {
    const wish = wishes.get(wishId);
    return [...(wishCards.get(wishId) ?? [])].flatMap((id) => {
      const owned = creatorCards.get(id);
      if (
        owned &&
        (owned.state !== 'ready' ||
          owned.visibility !== 'public' ||
          owned.approved_revision === null)
      )
        return [];
      const card = data.characters.find((item) => item.id === id);
      return card && wish
        ? [
            wishBounty.card(wish, {
              id,
              name: card.name,
              description: card.description,
              cover_url: card.avatar_url || null,
              responded_at: wish.created_at,
              is_mine: Boolean(owned),
              chat_turns: null,
              award_credits: null,
              review: null,
            }),
          ]
        : [];
    });
  }
  function wishView(wish: CharacterWish): CharacterWish {
    return { ...wish, response_count: visibleWishCards(wish.id).length };
  }
  function linkWishCard(wishId: string, characterId: string): boolean {
    const wish = wishes.get(wishId);
    const card = creatorCards.get(characterId);
    if (
      !wish ||
      withdrawnWishes.has(wishId) ||
      wish.visibility !== 'public' ||
      !card ||
      card.state !== 'ready' ||
      card.visibility !== 'public' ||
      card.approved_revision === null
    )
      return false;
    if (scenario === 'wishes-response-error' && !wishLinkFailureDelivered) {
      wishLinkFailureDelivered = true;
      return false;
    }
    const cards = wishCards.get(wishId) ?? new Set<string>();
    cards.add(characterId);
    wishCards.set(wishId, cards);
    // The logged-in creator is excluded from recipients; another creator's earlier response is seeded below.
    return true;
  }
  let creatorAnalyticsFailureDelivered = false;
  let creatorFailureDelivered = false;
  let creatorReviewFailureDelivered = false;
  let claimedAt: string | null = null;
  const canClaimCheckin = () =>
    !claimedAt || Date.now() >= Date.parse(getNextDailyCheckinAt(claimedAt));
  let epoch = 0;
  // 回复停住直到测试放行（POST /__preview/reply）：reply-tour 场景默认停住，其他场景可由 { hold: true } 打开。
  // 让「离开时还在写」这类断言不受开发模式现编译页面的快慢影响。
  let holdingReplies = false;
  let holdCapMs = 60_000;
  let releaseReplies: () => void = () => {};
  let repliesReleased: Promise<void> = Promise.resolve();
  const holdReplies = (capMs: number) => {
    holdingReplies = true;
    holdCapMs = capMs;
    repliesReleased = new Promise((resolve) => {
      releaseReplies = resolve;
    });
  };
  const letRepliesGo = () => {
    holdingReplies = false;
    releaseReplies();
    repliesReleased = Promise.resolve();
  };
  let favoriteIds = new Set<string>();
  const characterLikes = new Set<string>();
  const characterComments = new Map<string, CharacterComment[]>();
  const removedCharacterComments = new Set<string>();
  const reportedCharacterComments = new Set<string>();
  let characterLikeFailureDelivered = false;
  let characterFavoriteFailureDelivered = false;
  let characterCommentFailureDelivered = false;
  function characterCommentsFor(id: string) {
    if (!characterComments.has(id)) {
      const index = data.characters.findIndex((item) => item.id === id);
      const samples = [
        '这个角色会认真接住你的话，慢慢聊很有意思。',
        '开场就能接着探索，故事推进挺自然。',
        '喜欢这种温柔但有自己想法的角色。',
      ];
      characterComments.set(
        id,
        Array.from({ length: index === 0 ? 23 : index === 17 ? 0 : 3 }, (_, i) => ({
          id: `90000000-0000-4000-${String(index + 8000)}-${String(i + 1).padStart(12, '0')}`,
          author: `旅人 ${String(i + 1).padStart(6, '0')}`,
          is_mine: false,
          is_wish_owner_review: false,
          body: i < 3 ? samples[i]! : `这是第 ${i + 1} 位演示玩家的角色体验。`,
          created_at: new Date(Date.now() - (i + 1) * 3600_000).toISOString(),
        }))
      );
    }
    return characterComments.get(id)!;
  }
  const characterSocialFor = (id: string): CharacterSocial => {
    const index = data.characters.findIndex((item) => item.id === id);
    const replyLikes = [...messageLikes].filter((key) =>
      data.sessions.some(
        (session) => session.character_id === id && key.startsWith(`${session.id}:`)
      )
    ).length;
    return {
      liked: characterLikes.has(id),
      like_count:
        (index === 17 ? 0 : 128 + Math.max(index, 0) * 7) +
        Number(characterLikes.has(id)) +
        replyLikes,
      favorite_count:
        (index === 17 ? 0 : 86 + Math.max(index, 0) * 3) + Number(favoriteIds.has(id)),
      comment_count: characterCommentsFor(id).length,
    };
  };
  let pendingImages = new Map<
    string,
    { readyAt: number; failed: boolean; attempt: ImagePlazaAttempt }
  >();
  const imageKeys = new Map<string, ImagePlazaAttempt>();
  const quotes = new Map<string, { credits: number; expiresAt: number }>();
  const videoQuotes = new Map<
    string,
    { credits: number; expiresAt: number; params: VideoPlazaQuoteRequest }
  >();
  const videoAttempts = new Map<string, VideoPlazaAttempt>();
  const streams = new Set<ServerResponse>();
  const requests: { method: string; path: string; thinking_enabled?: boolean }[] = [];
  const preflights: string[] = [];
  const unhandled: string[] = [];
  /** 玩家改过的回复，改之前的原文 */
  const originalReplies = new Map<string, string>();
  const branchRequests = new Map<
    string,
    { sourceSessionId: string; messageId: string; sessionId: string }
  >();
  let branchFailureDelivered = false;
  const messageLikes = new Set<string>();
  const replyFeedback = createChatFeedbackFixture();
  const chatFolders = createChatFolderFixture();
  const bioLink = createBioLinkFixture();
  const growthPrompts = createGrowthPromptFixture();
  const messageCenter = createMessageCenterFixture();
  const feedbackCampaigns = createFeedbackCampaignFixture();
  const novels = createNovelFixture();
  const memoryPanel = createMemoryPanelFixture();
  const chatTools = createChatToolsFixture();
  const chatImages = createChatImageFixture(`${api}/assets/scene.svg`);
  const continuations = createContinuationFixture();
  const continuationContext = () => ({
    api,
    scenario,
    characters: data.characters,
    config: data.generation.config,
    coverUrl: (id: string) => creatorCovers.get(id)?.image_url ?? null,
  });
  const playerAssistant = createPlayerAssistantFixture();
  const paymentFlow = createPaymentFlowFixture();
  const creatorTest = createCreatorTestFixture();
  const cardMods = createCardModFixture((id) => advancedCards.titleOf(id));
  const advancedCards = createAdvancedCardFixture(api, creatorOwner, cardMods.displayIn);
  // 试聊会话照常放在 data.sessions / data.messages 里，发消息、删消息走已有会话接口
  const creatorTestContext = () => ({
    sessions: data.sessions,
    messages: data.messages,
    templates: () => {
      const sample = makeData(api).messages;
      return { greeting: sample[0]!, user: sample[1]!, assistant: sample[2]! };
    },
    baseSession: () => makeData(api).sessions[0]!,
    stamp,
    randomId: randomUUID,
  });
  let messageLikeFailureDelivered = false;
  let messageEditFailureDelivered = false;

  function currentConversationMessages(sessionId: string): ChatMessage[] {
    const candidates = data.messages.filter((message) => message.session_id === sessionId);
    const assistants = new Map<number, ChatMessage>();
    const users = new Map<number, ChatMessage>();
    for (const message of candidates) {
      const target = message.role === 'assistant' ? assistants : users;
      if (
        !target.has(message.turn_index) ||
        target.get(message.turn_index)!.revision < message.revision
      )
        target.set(message.turn_index, message);
    }
    return [...assistants.values()]
      .sort((a, b) => a.turn_index - b.turn_index)
      .flatMap((message) => {
        const user = users.get(message.turn_index);
        const reply = {
          ...message,
          ...(message.turn_index > 0
            ? { liked: messageLikes.has(`${sessionId}:${message.id}`) }
            : {}),
        };
        return user ? [{ ...user, revision: message.revision }, reply] : [reply];
      });
  }

  function conversationPage(session: ChatSession, beforeTurn?: number) {
    const all = currentConversationMessages(session.id).filter(
      (message) => beforeTurn === undefined || message.turn_index < beforeTurn
    );
    const turns = [
      ...new Set(
        all.filter((message) => message.turn_index > 0).map((message) => message.turn_index)
      ),
    ];
    const keep = new Set(turns.slice(-25));
    const hasMore = turns.length > 25;
    const share = continuations.shareOf(scenario, session);
    return {
      session,
      messages: all.filter(
        (message) => keep.has(message.turn_index) || (!hasMore && message.turn_index === 0)
      ),
      has_more: hasMore,
      ...(share && beforeTurn === undefined ? { continuation_share: share } : {}),
    };
  }

  function visibleLobbyCards() {
    return data.characters
      .filter((card) => {
        const creation = creatorCards.get(card.id);
        return (
          !creation ||
          (creation.state === 'ready' &&
            creation.visibility === 'public' &&
            creation.approved_revision !== null)
        );
      })
      .map((card) => ({
        id: card.id,
        name: card.name,
        description: card.description,
        avatar_url: card.avatar_url,
        personality_tags: card.personality_tags,
        author_name: card.author_name,
        is_featured: card.is_featured,
        ...(card.card_format ? { card_format: card.card_format } : {}),
      }));
  }

  function reset(next: Scenario, lobbyCardCount = 36) {
    onboardingRounds =
      next === 'new-user-near-creator'
        ? 9
        : next === 'new-user-creator-ready'
          ? 10
          : next === 'new-user-replied'
            ? 1
            : 0;
    epoch += 1;
    letRepliesGo();
    // 人工预览时 25 秒后自己写完，够走完一遍引导；用例要精确控制时显式 { hold: true }
    if (next === 'reply-tour') holdReplies(25_000);
    for (const stream of streams) stream.end();
    streams.clear();
    data = makeData(api, next.startsWith('lobby-rotation') ? lobbyCardCount : 18);
    if (next === 'lobby-rotation-worlds') data.characters.push(...lobbyWorldCards(api));
    if (next === 'chat-surplus' || next === 'chat-surplus-fallback') useSurplusPreviewCatalog(data);
    // 试聊只用畅聊模型：试聊场景按畅聊开放准备模型目录
    applyFreeZoneScenario(data, isCreatorTestScenario(next) ? 'free-zone' : next);
    lobbyCurrent = null;
    lobbyPrevious = null;
    lobbyBatchCount = 0;
    lobbyClockOffset = 0;
    lobbyFailureDelivered = false;
    lobbyActions.length = 0;
    lobbyExposures.clear();
    creatorCards.clear();
    deletedCreatorCards.clear();
    creatorCovers.clear();
    creatorTest.reset(next);
    advancedCards.reset();
    cardMods.reset();
    creatorTest.seedCard(creatorCards, data.characters, creatorOwner, stamp);
    wishes.clear();
    wishCards.clear();
    withdrawnWishes.clear();
    wishNotifications.clear();
    wishFailureDelivered = false;
    wishLinkFailureDelivered = false;
    const samples = [
      {
        id: WISH_IDS.adventure,
        body: '想玩一个有自己生活的深海探险家。表面上总是开玩笑，遇到危险却会认真保护同伴，故事从一封没有署名的海图开始。',
        visibility: 'public',
        is_mine: false,
        wanted_count: 18,
      },
      {
        id: WISH_IDS.detective,
        body: '希望有一张双人破案的角色卡。对方很敏锐，但不要直接给我答案，留一点线索让我自己发现。',
        visibility: 'public',
        is_mine: false,
        wanted_count: 27,
      },
      {
        id: WISH_IDS.minePublic,
        body: '想开一间深夜书店，每位来客都有一段没说出口的故事。可以慢慢聊天，不需要每一轮都出大事件。',
        visibility: 'public',
        is_mine: true,
        wanted_count: 7,
      },
      {
        id: WISH_IDS.mineGarden,
        body: '想和一位经营山间小旅馆的朋友，一起把荒废的花园重新种好。',
        visibility: 'public',
        is_mine: true,
        wanted_count: 1,
      },
    ] as const;
    for (const [index, sample] of samples.entries())
      wishes.set(sample.id, {
        ...sample,
        supported: false,
        response_count: 0,
        created_at: new Date(Date.now() - index * 3600_000).toISOString(),
        author: null,
        bounty: null,
      });
    wishCards.set(WISH_IDS.minePublic, new Set([data.characters[1]!.id]));
    wishBounty.reset();
    if (next === 'wishes-bounty')
      wishBounty.seed(wishes, wishCards, [data.characters[2]!.id, data.characters[3]!.id]);
    if (next.startsWith('wishes')) {
      const sample = data.characters[0]!;
      creatorCards.set(WISH_IDS.ownCard, {
        id: WISH_IDS.ownCard,
        owner_user_id: creatorOwner,
        name: '深海来客',
        description: '一张神秘海图，一位不肯解释的旅人。',
        cover_asset_id: 'a4000000-0000-4000-8000-000000000001',
        cover_url: sample.avatar_url,
        tags: ['奇幻'],
        draft: {
          ...emptyCharacterDraft(),
          name: '深海来客',
          description: '一张神秘海图，一位不肯解释的旅人。',
          opening: '「准备好出发了吗？」',
          background: '一位经验丰富的深海探险者，乐观而谨慎。',
          tags: ['奇幻'],
          statusBar: STATUS_BAR_EXAMPLES[0]!.template,
        },
        state: 'ready',
        visibility: 'public',
        review_status: 'approved',
        review_message: null,
        revision: 1,
        submitted_revision: 1,
        published_revision: 1,
        approved_revision: 1,
        created_at: stamp(),
        updated_at: stamp(),
      });
      data.characters.push({ ...sample, id: WISH_IDS.ownCard, name: '深海来客' });
      wishNotifications.set(WISH_IDS.notification, {
        id: WISH_IDS.notification,
        scope: 'personal',
        category: 'interaction',
        title: '你期待的角色有回应了',
        body: '有人为你期待的深夜书店故事创作了角色，去看看吧。',
        published_at: stamp(),
        created_at: stamp(),
        is_read: false,
        kind: 'character_wish_response',
        action_path: `/wishes/${WISH_IDS.minePublic}`,
        metadata: { wish_id: WISH_IDS.minePublic, character_id: data.characters[1]!.id },
      });
    }
    creatorAnalyticsFailureDelivered = false;
    creatorFailureDelivered = false;
    creatorReviewFailureDelivered = false;
    branchRequests.clear();
    originalReplies.clear();
    branchFailureDelivered = false;
    messageLikes.clear();
    replyFeedback.reset();
    chatFolders.reset();
    bioLink.reset(next);
    growthPrompts.reset();
    messageCenter.reset();
    feedbackCampaigns.reset(next);
    novels.reset(next);
    memoryPanel.reset(next);
    chatTools.reset();
    chatImages.reset(next);
    continuations.reset(next, api, data.generation.config);
    playerAssistant.reset();
    previewGuest.reset();
    previewTelegramHandoff.reset();
    messageLikeFailureDelivered = false;
    messageEditFailureDelivered = false;
    scenario = next;
    claimedAt = next === 'checked' ? stamp() : null;
    favoriteIds = new Set(
      next === 'creation'
        ? data.characters.slice(0, 4).map((item) => item.id)
        : next === 'character-social'
          ? [IDS.character]
          : []
    );
    characterLikes.clear();
    characterComments.clear();
    removedCharacterComments.clear();
    reportedCharacterComments.clear();
    characterLikeFailureDelivered = false;
    characterFavoriteFailureDelivered = false;
    characterCommentFailureDelivered = false;
    pendingImages = new Map();
    imageKeys.clear();
    quotes.clear();
    videoQuotes.clear();
    videoAttempts.clear();
    requests.length = 0;
    preflights.length = 0;
    unhandled.length = 0;
    paymentFlow.reset({ autoComplete: next !== 'recharge-retry' });
    if (
      next === 'recharge' ||
      next === 'recharge-unavailable' ||
      next === 'recharge-checkout' ||
      next === 'recharge-retry'
    ) {
      const basePlan = data.plans.plans[0]!;
      data.plans.plans = [
        { ...basePlan, variant: 'entry', badge_text: null, highlight_text: null },
        {
          ...basePlan,
          id: 'preview-credits-30',
          price_cents: 3000,
          original_price_cents: 3600,
          credits_amount: 18000,
          bonus_credits: 3600,
          badge_text: '推荐',
          highlight_text: null,
        },
        {
          ...basePlan,
          id: 'preview-credits-68',
          variant: 'standard',
          price_cents: 6800,
          original_price_cents: 8800,
          credits_amount: 40800,
          bonus_credits: 10200,
          badge_text: null,
          highlight_text: null,
        },
        {
          ...basePlan,
          id: 'preview-credits-128',
          variant: 'premium',
          price_cents: 12800,
          original_price_cents: 16800,
          credits_amount: 76800,
          bonus_credits: 27200,
          badge_text: null,
          highlight_text: null,
        },
      ];
    }
    if (next === 'recharge-empty') data.plans.plans = [];
    if (next === 'recharge-unavailable')
      data.plans.payment_channels = {
        alipay_enabled: false,
        wxpay_enabled: false,
        default_payment_type: 'alipay',
      };
    if (next === 'recharge-checkout' || next === 'recharge-retry') {
      data.plans.payment_channels = {
        alipay_enabled: true,
        wxpay_enabled: true,
        default_payment_type: 'alipay',
      };
    }
    if (next === 'vip' || next === 'vip-mixed' || next === 'free-zone-vip-member')
      Object.assign(data.vip, {
        active: true,
        remaining_days: 31,
        valid_from: stamp(),
        valid_until: later(),
        last_plan_id: 'month',
        entry_badge_visible: false,
      });
    if (isVipRenewalScenario(next)) Object.assign(data.vip, vipRenewalFixture(next).status);
    if (next === 'vip-mixed') {
      Object.assign(data.vip.benefits!, { checkin_main_credits: 30, checkin_bonus_credits: 120 });
      Object.assign(data.plans.vip_plans![0]!, { bonus_credits: 2000, bonus_main_credits: 1000 });
    }
    if (next === 'empty') {
      data.characters = [];
      data.sessions = [];
      data.works = [];
    }
    if (next === 'new-user') {
      data.messages = data.messages.filter((message) => message.turn_index === 0);
      for (const session of data.sessions) session.message_count = 0;
    }
    if (next === 'no-balance')
      Object.assign(data.wallet, {
        credits: 0,
        total_credits: 0,
        main_credits: 0,
        bonus_credits: 0,
      });
    if (next === 'chat-folders') {
      const sample = makeFolderSessionSamples(data.sessions[0]!, data.characters);
      data.sessions = sample.sessions;
      chatFolders.reset(sample.folders);
    }
    if (next === 'chat-sessions') {
      const messages = data.messages;
      data.sessions = makeChatSessionSamples(data.sessions[0]!);
      data.messages = data.sessions.flatMap((session, index) =>
        messages.map((message, messageIndex) => ({
          ...message,
          id: `55000000-0000-4000-8000-${String(index * 10 + messageIndex + 1).padStart(12, '0')}`,
          session_id: session.id,
          created_at: session.created_at,
        }))
      );
    }
    if (
      next === 'chat-branch' ||
      next === 'chat-branch-error' ||
      next === 'chat-edit' ||
      next === 'chat-edit-error' ||
      isChatImageScenario(next) ||
      isContinuationScenario(next)
    ) {
      const count = isContinuationScenario(next)
        ? continuationTurnCount(next)
        : next === 'chat-branch'
          ? 200
          : next.startsWith('chat-edit')
            ? 12
            : 20;
      const userTemplate = data.messages[1]!;
      const assistantTemplate = data.messages[2]!;
      data.messages = [
        data.messages[0]!,
        ...Array.from({ length: count }, (_, index) => {
          const turn = index + 1;
          const suffix = String(turn).padStart(12, '0');
          return [
            {
              ...userTemplate,
              id: `51000000-0000-4000-8000-${suffix}`,
              turn_index: turn,
              content: `第 ${turn} 轮：我们继续走到这里。`,
            },
            {
              ...assistantTemplate,
              id: `52000000-0000-4000-8000-${suffix}`,
              turn_index: turn,
              content:
                `「这是第 ${turn} 轮的故事。」旅人停在路口，等你决定接下来怎么走。` +
                (next.startsWith('chat-edit') && turn >= 11 ? EDIT_REPLY_PANELS : ''),
              postprocess_version: next.startsWith('chat-edit') && turn >= 11 ? 1 : undefined,
            },
          ];
        }).flat(),
      ];
      if (isContinuationScenario(next)) nameSharerInLastTurn(data.messages);
      Object.assign(data.sessions[0]!, {
        message_count: count * 2,
        last_message_preview: `第 ${count} 轮的故事。`,
      });
    }
  }

  function creditBonus(amount: number) {
    data.wallet.bonus_credits += amount;
    data.wallet.credits += amount;
    data.wallet.total_credits += amount;
  }

  function reconcileImages() {
    for (const [id, pending] of pendingImages) {
      if (Date.now() < pending.readyAt || scenario === 'image-pending') continue;
      const attempt = pending.attempt;
      attempt.status = pending.failed ? 'failed' : 'ready';
      attempt.updated_at = stamp();
      attempt.error_code = pending.failed ? 'provider_error' : null;
      if (!pending.failed) {
        attempt.artifacts = [
          { id: randomUUID(), image_url: `${api}/assets/scene.svg`, width: 768, height: 1024 },
        ];
        data.wallet.main_credits -= attempt.quote_credits;
        data.wallet.credits -= attempt.quote_credits;
        data.wallet.total_credits -= attempt.quote_credits;
      }
      pendingImages.delete(id);
    }
  }

  function json(res: ServerResponse, status: number, body: unknown) {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(body));
  }
  const ok = (res: ServerResponse, value: unknown) =>
    json(res, 200, { success: true, data: value });
  const fail = (res: ServerResponse, status: number, code: string, message: string) =>
    json(res, status, { success: false, error: { code, message } });

  const server = createServer(async (req, res) => {
    // Host and Origin checks keep the state-changing controls local, including DNS rebinding.
    if (req.headers.host !== `${HOST}:${apiPort}`) {
      fail(res, 403, 'local_only', '仅限本地预览');
      return;
    }
    const origin = req.headers.origin;
    if (origin && origin !== app && origin !== api) {
      fail(res, 403, 'local_only', '不接受外部来源');
      return;
    }
    if (origin) res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader(
      'Access-Control-Allow-Headers',
      'Content-Type, X-Request-Id, X-Init-Data, X-Client-Surface'
    );
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, PUT, DELETE, OPTIONS');
    res.setHeader('Cache-Control', 'no-store');
    if (req.method === 'OPTIONS') {
      const preflightPath = new URL(req.url ?? '/', api).pathname;
      preflights.push(preflightPath);
      if (preflights.length > 500) preflights.shift();
      res.writeHead(204).end();
      return;
    }
    const url = new URL(req.url ?? '/', api);
    const path = url.pathname;
    const method = req.method ?? 'GET';
    try {
      let raw = '';
      for await (const chunk of req) {
        raw += chunk.toString();
        if (raw.length > (/^\/api\/(creator|advanced-cards)\//.test(path) ? 29_000_000 : 65_536)) {
          fail(res, 413, 'body_too_large', '预览请求过大');
          return;
        }
      }
      const body: unknown = raw ? JSON.parse(raw) : {};
      if (productAuthFixture({ req, res, path, method, body, scenario })) return;
      if (path === '/__preview/health' && method === 'GET') {
        json(res, 200, { protocol: PREVIEW_PROTOCOL, root: process.cwd(), app, api });
        return;
      }
      // Connection keep-warm target, matching the real database-free health route.
      if (path === '/health' && method === 'GET') {
        ok(res, { status: 'ok', timestamp: new Date().toISOString() });
        return;
      }
      if (path === '/__preview/state' && method === 'GET') {
        reconcileImages();
        json(res, 200, {
          scenario,
          claimed: !canClaimCheckin(),
          wallet: data.wallet,
          requests,
          preflights,
          unhandled,
          creator_test: creatorTest.state(),
          continuations: continuations.state(),
          payment_flow: paymentFlow.state(),
          lobby: {
            current: lobbyCurrent,
            previous: lobbyPrevious,
            batches_created: lobbyBatchCount,
            actions: lobbyActions,
            exposures: [...lobbyExposures.values()],
          },
        });
        return;
      }
      if (path === '/__preview/reset' && method === 'POST') {
        const requested =
          typeof body === 'object' && body !== null && 'scenario' in body
            ? body.scenario
            : undefined;
        if (!isScenario(requested)) {
          fail(res, 400, 'invalid_scenario', '请选择已定义场景');
          return;
        }
        const count =
          body && typeof body === 'object' && 'lobby_card_count' in body
            ? body.lobby_card_count
            : 36;
        if (typeof count !== 'number' || !Number.isInteger(count) || count < 12 || count > 1000) {
          fail(res, 400, 'invalid_fixture_size', '角色数量应为12至1000之间的整数');
          return;
        }
        reset(requested, count);
        json(res, 200, { scenario });
        return;
      }
      if (path === '/__preview/reply' && method === 'POST') {
        const hold =
          typeof body === 'object' && body !== null && 'hold' in body && body.hold === true;
        if (hold) holdReplies(60_000);
        else letRepliesGo();
        ok(res, { holding: hold });
        return;
      }
      if (path === '/__preview/lobby' && method === 'POST') {
        // Local fixture controls only; no environment, account or remote data access.
        const control = body as { advance_hours?: number; remove_character_id?: string };
        if (typeof control.advance_hours === 'number' && Number.isFinite(control.advance_hours))
          lobbyClockOffset += Math.max(0, Math.min(2400, control.advance_hours)) * 3600_000;
        if (control.remove_character_id)
          data.characters = data.characters.filter(
            (card) => card.id !== control.remove_character_id
          );
        ok(res, { now: new Date(lobbyNow()).toISOString() });
        return;
      }
      if (path === '/' && method === 'GET') {
        const html = await readFile(new URL('./hub.html', import.meta.url), 'utf8');
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(
          html.replace('__BOOTSTRAP__', JSON.stringify({ app, scenarios, current: scenario }))
        );
        return;
      }
      if (path === '/assets/scene.svg' && method === 'GET') {
        const tone = Number(url.searchParams.get('tone') ?? 0) % 3;
        const colors = ['#afa9ef', '#93c8b6', '#debda3'];
        res.writeHead(200, {
          'Content-Type': 'image/svg+xml',
          'Cache-Control': 'public, max-age=3600',
        });
        res.end(
          `<svg xmlns="http://www.w3.org/2000/svg" width="768" height="1024" viewBox="0 0 768 1024"><defs><linearGradient id="g" x2="0" y2="1"><stop stop-color="${colors[tone] ?? colors[0]}"/><stop offset="1" stop-color="#20243a"/></linearGradient></defs><path fill="url(#g)" d="M0 0h768v1024H0z"/><circle fill="#f9eaca" opacity=".8" cx="540" cy="240" r="72"/><path fill="#484e6d" d="M0 640 240 330 480 670 650 470 768 580V1024H0"/><path fill="#27394b" d="M0 790 200 580 430 850 600 700 768 810V1024H0"/><path fill="#b3cbd4" opacity=".5" d="M320 1024 400 810 430 850 460 1024z"/></svg>`
        );
        return;
      }

      if (
        /^\/assets\/plaza-video\/(?:master\.m3u8|[01]\/(?:index\.m3u8|segment[0-9]+\.mpegts))$/.test(
          path
        ) &&
        (method === 'GET' || method === 'HEAD')
      ) {
        const file = await readFile(new URL(`.${path}`, import.meta.url));
        res.writeHead(200, {
          'Content-Type': path.endsWith('.m3u8') ? 'application/vnd.apple.mpegurl' : 'video/mp2t',
          'Content-Length': file.length,
        });
        res.end(method === 'HEAD' ? undefined : file);
        return;
      }

      if (path === '/assets/video-preview.mp4' && (method === 'GET' || method === 'HEAD')) {
        const video = await readFile(new URL('./assets/video-preview.mp4', import.meta.url));
        const range = req.headers.range;
        const match = range?.match(/^bytes=(\d*)-(\d*)$/);
        const suffix = match && !match[1] ? Number(match[2]) : null;
        const start =
          suffix !== null ? Math.max(0, video.length - suffix) : Number(match?.[1] || 0);
        const end =
          match?.[2] && suffix === null
            ? Math.min(Number(match[2]), video.length - 1)
            : video.length - 1;
        if (
          range &&
          (!match ||
            (!match[1] && !match[2]) ||
            suffix === 0 ||
            !Number.isSafeInteger(start) ||
            !Number.isSafeInteger(end) ||
            start > end ||
            start >= video.length)
        ) {
          res.writeHead(416, { 'Content-Range': `bytes */${video.length}` }).end();
          return;
        }
        res.writeHead(range ? 206 : 200, {
          'Content-Type': 'video/mp4',
          'Accept-Ranges': 'bytes',
          'Content-Length': end - start + 1,
          'Cache-Control': 'public, max-age=3600',
          ...(range ? { 'Content-Range': `bytes ${start}-${end}/${video.length}` } : {}),
        });
        res.end(method === 'HEAD' ? undefined : video.subarray(start, end + 1));
        return;
      }

      const request = {
        method,
        path,
        ...(typeof body === 'object' &&
        body !== null &&
        'thinking_enabled' in body &&
        typeof body.thinking_enabled === 'boolean'
          ? { thinking_enabled: body.thinking_enabled }
          : {}),
      };
      requests.push(request);
      if (requests.length > 500) requests.shift();
      reconcileImages();
      if (path === '/api/telemetry/usage-time' && method === 'POST') {
        ok(res, { accepted: true });
        return;
      }
      if (method === 'POST' && /^\/api\/telemetry\/(page|action|request)/.test(path)) {
        ok(res, { recorded: true });
        return;
      }
      // 年龄确认：只有 age-gate 场景当新用户弹，其余场景当老用户（不挡别的用例）。
      if (path === '/api/users/age-gate') {
        if (method === 'GET') ok(res, { required: scenario === 'age-gate' });
        else ok(res, { recorded: true });
        return;
      }
      if (path === '/api/users/onboarding' && method === 'GET') {
        if (scenario === 'onboarding-error') {
          fail(res, 503, 'ONBOARDING_UNAVAILABLE', '预览：引导读取失败');
          return;
        }
        const eligible = scenario.startsWith('new-user') && onboardingRounds < 10;
        ok(
          res,
          UserOnboardingSchema.parse({
            eligible,
            expires_at: eligible ? new Date(Date.now() + 7 * 86400_000).toISOString() : null,
          })
        );
        return;
      }
      if (path === '/api/users/settings') {
        if (method === 'PATCH')
          Object.assign(data.settings, PatchUserSettingsRequestSchema.parse(body));
        else if (method !== 'GET') {
          fail(res, 405, 'method_not_allowed', '方法不支持');
          return;
        }
        ok(res, { settings: data.settings });
        return;
      }
      if (path === '/api/wallet/balance' && method === 'GET') {
        ok(res, data.wallet);
        return;
      }
      if (path === '/api/wallet/checkin' && method === 'GET') {
        ok(res, {
          checkin: {
            can_claim: canClaimCheckin(),
            last_claimed_at: claimedAt,
            next_claim_at: claimedAt ? getNextDailyCheckinAt(claimedAt) : null,
            reward_credits: data.vip.active ? 150 : 30,
            base_reward_credits: data.vip.active ? 0 : 30,
            vip_reward_credits: data.vip.active ? 150 : 0,
            main_reward_credits: data.vip.active
              ? (data.vip.benefits?.checkin_main_credits ?? 0)
              : 0,
            bonus_reward_credits: data.vip.active
              ? (data.vip.benefits?.checkin_bonus_credits ?? 150)
              : 30,
          },
        });
        return;
      }
      if (path === '/api/wallet/checkin' && method === 'POST') {
        if (scenario === 'checkin-error') {
          fail(res, 503, 'preview_unavailable', '签到暂时未成功，请重试');
          return;
        }
        if (!canClaimCheckin()) {
          fail(res, 409, 'already_claimed', '今日已签到');
          return;
        }
        claimedAt = stamp();
        const reward = data.vip.active ? 150 : 30;
        const mainGift = data.vip.active ? (data.vip.benefits?.checkin_main_credits ?? 0) : 0;
        data.wallet.main_credits += mainGift;
        data.wallet.credits += mainGift;
        data.wallet.total_credits += mainGift;
        creditBonus(reward - mainGift);
        ok(res, {
          wallet: data.wallet,
          checkin: {
            claimed_at: claimedAt,
            next_claim_at: getNextDailyCheckinAt(claimedAt),
            reward_credits: reward,
            base_reward_credits: data.vip.active ? 0 : 30,
            vip_reward_credits: data.vip.active ? 150 : 0,
            main_reward_credits: data.vip.active
              ? (data.vip.benefits?.checkin_main_credits ?? 0)
              : 0,
            bonus_reward_credits: data.vip.active
              ? (data.vip.benefits?.checkin_bonus_credits ?? 150)
              : 30,
          },
        });
        return;
      }
      if (path === '/api/wallet/spending' && method === 'GET') {
        ok(res, { items: walletSpendingFixture(scenario) });
        return;
      }
      if (path === '/api/vip/status' && method === 'GET') {
        if (scenario === 'vip-error') fail(res, 503, 'preview_unavailable', '权益暂不可用');
        else ok(res, data.vip);
        return;
      }
      if (path === '/api/vip/entry-viewed' && method === 'POST') {
        data.vip.entry_badge_visible = false;
        ok(res, data.vip);
        return;
      }
      if (path === '/api/payment/plans' && method === 'GET') {
        if (scenario === 'recharge-error') {
          fail(res, 503, 'preview_unavailable', '充值套餐暂不可用');
          return;
        }
        ok(res, data.plans);
        return;
      }
      if (path === '/api/payment/orders' && method === 'GET') {
        ok(res, {
          items:
            scenario === 'recharge-checkout' || scenario === 'recharge-retry'
              ? paymentFlow.listOrders()
              : [],
          next_cursor: null,
        });
        return;
      }
      if (path === '/api/payment/orders' && method === 'POST') {
        if (scenario === 'recharge-checkout' || scenario === 'recharge-retry') {
          try {
            ok(res, paymentFlow.createOrder(body, data.plans));
          } catch (error) {
            if (error instanceof PaymentFlowFailure) {
              fail(res, error.status, error.code, error.message);
            } else {
              throw error;
            }
          }
          return;
        }
        fail(res, 409, 'preview_payment_disabled', '本地预览不创建真实支付订单');
        return;
      }
      const paymentOrderMatch = path.match(/^\/api\/payment\/orders\/([A-Za-z0-9_-]+)$/);
      if (paymentOrderMatch && method === 'GET') {
        const order = paymentFlow.getOrder(paymentOrderMatch[1]!, data.wallet, data.vip);
        if (!order) {
          fail(res, 404, 'NOT_FOUND', 'Payment order not found');
          return;
        }
        ok(res, { order });
        return;
      }
      if (path === '/api/payment/telemetry' && method === 'POST') {
        try {
          paymentFlow.recordTelemetry(body);
          res.writeHead(204, { 'Cache-Control': 'no-store' });
          res.end();
        } catch (error) {
          if (error instanceof PaymentFlowFailure) {
            fail(res, error.status, error.code, error.message);
          } else {
            throw error;
          }
        }
        return;
      }
      const memoryResult = memoryPanel.handle(method, path, body, scenario);
      if (memoryResult instanceof MemoryPanelFailure) {
        fail(res, memoryResult.status, memoryResult.code, memoryResult.message);
        return;
      }
      if (memoryResult !== undefined) {
        ok(res, memoryResult);
        return;
      }
      const imageResult = chatImages.handle(method, path, body);
      if (imageResult instanceof ChatImageFailure) {
        fail(res, imageResult.status, imageResult.code, imageResult.message);
        return;
      }
      if (imageResult !== undefined) {
        ok(res, imageResult);
        return;
      }
      const toolsResult = chatTools.handle(method, path, body);
      if (toolsResult !== undefined) {
        ok(res, toolsResult);
        return;
      }
      const continuationResult = continuations.handle(
        method,
        path,
        url,
        body,
        continuationContext()
      );
      if (continuationResult instanceof ContinuationFailure) {
        fail(res, continuationResult.status, continuationResult.code, continuationResult.message);
        return;
      }
      if (continuationResult !== undefined) {
        ok(res, continuationResult);
        return;
      }
      if (await playerAssistant.handleHttp(method, path, url, body, res)) {
        return;
      }
      const growthResult = growthPrompts.handle(method, path, body, scenario);
      if (growthResult !== undefined) {
        ok(res, growthResult);
        return;
      }
      if (path.startsWith('/api/novels/')) {
        if (scenario === 'novels-error' && path === '/api/novels/feed') {
          fail(res, 503, 'SERVICE_UNAVAILABLE', '暂时没能加载，请稍后重试');
          return;
        }
        const novelResult = novels.handle(method, path, url, body);
        if (novelResult === NOVEL_NOT_FOUND) {
          fail(res, 404, 'NOT_FOUND', '这本书已下架');
          return;
        }
        if (novelResult === NOVEL_LOCKED) {
          fail(res, 403, 'NOVEL_LOCKED', '开通 VIP 或解锁后继续阅读');
          return;
        }
        if (novelResult !== undefined) {
          ok(res, novelResult);
          return;
        }
      }
      const messageResult = messageCenter.handle(method, path, url, body, scenario);
      if (messageResult !== undefined) {
        ok(res, messageResult);
        return;
      }
      const feedbackResult = feedbackCampaigns.handle(method, path, body, (amount) => {
        data.wallet.bonus_credits += amount;
        data.wallet.credits += amount;
      });
      if (feedbackResult !== undefined) {
        ok(res, feedbackResult);
        return;
      }
      if (path === '/api/notifications/entry-digest' && method === 'GET') {
        const surface = url.searchParams.get('surface');
        ok(res, {
          account_created_at: new Date(Date.now() - 86_400_000 * 30).toISOString(),
          unread_count: 0,
          unread: [],
          history: [],
          ...(surface ? { feedback_campaigns: feedbackCampaigns.pendingPrompts() } : {}),
        });
        return;
      }
      if (path === '/api/community/entry' && method === 'GET') {
        ok(res, {
          enabled: true,
          title: '官方社群',
          description: '交流灵感，领取奖励',
          reward_days: 3,
          telegram_url: 'https://t.me/preview_community',
          fallback_handle: '@preview_community',
          claim_status:
            scenario === 'community-joined' || growthPrompts.communityRewarded
              ? 'rewarded'
              : 'unclaimed',
          rewarded_at: null,
        });
        return;
      }
      if (path === '/api/notifications/unread-count' && method === 'GET') {
        const unread = [...wishNotifications.values()].filter((item) => !item.is_read).length;
        ok(res, { official: 0, personal: unread, total: unread });
        return;
      }
      if (path === '/api/support/unread' && method === 'GET') {
        ok(res, { has_unread: false });
        return;
      }
      if (path === '/api/invite/entry-status' && method === 'GET') {
        ok(res, { entry_enabled: false, center_entered: true });
        return;
      }
      if (path === '/api/bio-link/check' && method === 'POST') {
        ok(res, bioLink.check(body));
        return;
      }
      if (path === '/api/bio-link/claim' && method === 'POST') {
        ok(
          res,
          bioLink.claim((amount) => {
            data.wallet.main_credits += amount;
            data.wallet.credits += amount;
          })
        );
        return;
      }
      if (path === '/api/invite/bind' && method === 'POST') {
        const code = (body as { invite_code?: unknown } | null)?.invite_code;
        // The standard fixture is an existing account; binding reaches a terminal
        // result without mutating any real invitation relationship.
        ok(res, {
          status:
            typeof code === 'string' && /^[A-Za-z0-9]{8}$/.test(code)
              ? 'not_new_user'
              : 'invalid_code',
        } satisfies InviteBindData);
        return;
      }
      if (path === '/api/notifications' && method === 'GET') {
        ok(res, {
          notifications:
            url.searchParams.get('scope') === 'official' ? [] : [...wishNotifications.values()],
          next_cursor: null,
        });
        return;
      }
      if (path === '/api/notifications/read' && method === 'POST') {
        const request = (typeof body === 'object' && body !== null ? body : {}) as {
          ids?: unknown;
          scope?: unknown;
          all?: unknown;
        };
        // 夹具里只有个人分类的心愿通知；「全部已读」只对 personal 生效。
        const ids =
          request.all === true
            ? request.scope === 'personal'
              ? [...wishNotifications.keys()]
              : []
            : Array.isArray(request.ids)
              ? request.ids
              : [];
        let marked = 0;
        for (const id of ids) {
          const notification = typeof id === 'string' ? wishNotifications.get(id) : undefined;
          if (notification && !notification.is_read) {
            notification.is_read = true;
            marked++;
          }
        }
        ok(res, { marked });
        return;
      }
      if (path.startsWith('/api/notifications/') && method === 'GET') {
        const notification = wishNotifications.get(path.split('/').pop()!);
        if (notification) ok(res, { notification });
        else fail(res, 404, 'NOT_FOUND', '消息不存在');
        return;
      }
      if (path === '/api/character-wishes' && method === 'GET') {
        const query = CharacterWishQuerySchema.parse(Object.fromEntries(url.searchParams));
        const items = [...wishes.values()]
          .filter(
            (item) =>
              !withdrawnWishes.has(item.id) &&
              (query.scope === 'mine' ? item.is_mine : item.visibility === 'public')
          )
          .map(wishView)
          .sort(
            (a, b) =>
              (query.sort === 'popular' ? b.wanted_count - a.wanted_count : 0) ||
              b.created_at.localeCompare(a.created_at) ||
              b.id.localeCompare(a.id)
          );
        const listed = wishBounty.list(items, query);
        ok(res, {
          ...listed,
          items: listed.items.slice(
            (query.page - 1) * query.page_size,
            query.page * query.page_size
          ),
          page: query.page,
          page_size: query.page_size,
          total: listed.items.length,
        });
        return;
      }
      if (path === '/api/character-wishes' && method === 'POST') {
        const input = CreateCharacterWishSchema.parse(body);
        if (scenario === 'wishes-error' && !wishFailureDelivered) {
          wishFailureDelivered = true;
          fail(res, 503, 'UNAVAILABLE', '这次没能提交，请重试。你写的内容还在。');
          return;
        }
        if (!wishes.has(input.id)) {
          const { bounty_credits, anonymous, ...wish } = input;
          if (bounty_credits > data.wallet.main_credits) {
            fail(res, 402, 'INSUFFICIENT_CREDITS', '星尘不够，充值后再发布悬赏');
            return;
          }
          data.wallet.main_credits -= bounty_credits;
          data.wallet.credits -= bounty_credits;
          data.wallet.total_credits -= bounty_credits;
          wishes.set(input.id, {
            ...wish,
            created_at: stamp(),
            is_mine: true,
            supported: false,
            wanted_count: 1,
            response_count: 0,
            author: anonymous ? null : { name: '测试用户' },
            bounty: bounty_credits ? collectingBounty(bounty_credits) : null,
          });
        }
        const existing = wishes.get(input.id)!;
        if (!existing.is_mine) {
          fail(res, 409, 'CONFLICT', '请重新提交心愿');
          return;
        }
        ok(res, { wish: wishView(existing) });
        return;
      }
      const wishMatch = path.match(
        /^\/api\/character-wishes\/([^/]+)(?:\/(support|responses|allocation))?$/
      );
      if (wishMatch) {
        const [, id, action] = wishMatch;
        const wish = wishes.get(id!);
        if (!wish || withdrawnWishes.has(id!)) {
          fail(res, 404, 'NOT_FOUND', '这个心愿已撤回或暂时不可查看');
          return;
        }
        if (method === 'GET' && !action) {
          ok(res, { wish: wishView(wish), cards: visibleWishCards(id!) });
          return;
        }
        if (method === 'DELETE' && !action) {
          if (!wish.is_mine) {
            fail(res, 403, 'FORBIDDEN', '只能撤回自己的心愿');
            return;
          }
          withdrawnWishes.add(id!);
          ok(res, { withdrawn: true });
          return;
        }
        if (method === 'PUT' && action === 'support') {
          const input = SupportCharacterWishSchema.parse(body);
          if (wish.visibility !== 'public' || wish.is_mine) {
            fail(res, 403, 'FORBIDDEN', '无法支持这个心愿');
            return;
          }
          wish.wanted_count += Number(input.supported) - Number(wish.supported);
          wish.supported = input.supported;
          ok(res, { wish: wishView(wish) });
          return;
        }
        if (method === 'POST' && action === 'allocation') {
          const input = AllocateCharacterWishBountySchema.parse(body);
          if (!wishBounty.allocate(wish, input)) {
            fail(res, 409, 'WISH_BOUNTY_NOT_ALLOCATING', '这条悬赏现在不在分配阶段，请刷新查看');
            return;
          }
          ok(res, { settled: true });
          return;
        }
        if (method === 'POST' && action === 'responses') {
          const input = RespondCharacterWishSchema.parse(body);
          if (!linkWishCard(id!, input.character_id)) {
            fail(res, 409, 'UNAVAILABLE', '请选择你已公开的角色');
            return;
          }
          ok(res, { linked: true });
          return;
        }
        fail(res, 405, 'METHOD_NOT_ALLOWED', '方法不支持');
        return;
      }
      if (path === '/api/characters/social' && method === 'GET') {
        const ids = (url.searchParams.get('ids') ?? '').split(',').filter(Boolean);
        const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
        if (!ids.length || ids.length > 40 || ids.some((id) => !uuid.test(id))) {
          fail(res, 400, 'BAD_REQUEST', '角色查询参数无效');
          return;
        }
        ok(res, {
          socials: [...new Set(ids)]
            .filter(
              (id) =>
                data.characters.some((item) => item.id === id) ||
                continuations.detailOf(id, continuationContext())
            )
            .map((character_id) => ({ character_id, ...characterSocialFor(character_id) })),
        } satisfies GetCharacterSocialsData);
        return;
      }
      const characterInteraction = path.match(
        /^\/api\/characters\/([^/]+)\/(social|like|comments)(?:\/([^/]+))?(\/report)?$/
      );
      if (characterInteraction) {
        const [, id, action, commentId, reporting] = characterInteraction;
        if (
          !id ||
          (!data.characters.some((item) => item.id === id) &&
            !continuations.detailOf(id, continuationContext()))
        ) {
          fail(res, 404, 'NOT_FOUND', '角色不存在');
          return;
        }
        if (action === 'social' && method === 'GET') {
          ok(res, { social: characterSocialFor(id) } satisfies GetCharacterSocialData);
          return;
        }
        if (action === 'like' && method === 'PUT') {
          const input = SetCharacterLikeSchema.safeParse(body);
          if (!input.success) {
            fail(res, 400, 'BAD_REQUEST', '点赞参数无效');
            return;
          }
          if (scenario === 'character-interaction-error' && !characterLikeFailureDelivered) {
            characterLikeFailureDelivered = true;
            fail(res, 503, 'SERVICE_UNAVAILABLE', '点赞暂时不可用');
            return;
          }
          if (input.data.liked) characterLikes.add(id);
          else characterLikes.delete(id);
          ok(res, { social: characterSocialFor(id) } satisfies GetCharacterSocialData);
          return;
        }
        if (action === 'comments') {
          const comments = characterCommentsFor(id);
          if (method === 'GET' && !commentId) {
            const offset = Number(url.searchParams.get('cursor') || 0);
            if (!Number.isSafeInteger(offset) || offset < 0) {
              fail(res, 400, 'BAD_REQUEST', '评论分页参数无效');
              return;
            }
            ok(res, {
              comments: comments.slice(offset, offset + 20),
              next_cursor: comments.length > offset + 20 ? String(offset + 20) : null,
            } satisfies GetCharacterCommentsData);
            return;
          }
          if (method === 'POST' && commentId && reporting) {
            const input = ReportCharacterCommentSchema.safeParse(body);
            if (!input.success) {
              fail(res, 400, 'BAD_REQUEST', '举报参数无效');
              return;
            }
            if (!comments.some((comment) => comment.id === commentId)) {
              fail(res, 404, 'NOT_FOUND', '评论不存在');
              return;
            }
            reportedCharacterComments.add(commentId);
            ok(res, { reported: true });
            return;
          }
          if (method === 'POST' && !commentId) {
            const input = CreateCharacterCommentSchema.safeParse(body);
            if (!input.success) {
              fail(res, 400, 'BAD_REQUEST', '评论请填写 1–500 个字');
              return;
            }
            const previous = [...characterComments.entries()]
              .flatMap(([characterId, rows]) => rows.map((comment) => ({ characterId, comment })))
              .find((item) => item.comment.id === input.data.id);
            if (
              removedCharacterComments.has(input.data.id) ||
              (previous &&
                (previous.characterId !== id ||
                  previous.comment.body !== input.data.body ||
                  !previous.comment.is_mine))
            ) {
              fail(res, 409, 'CONFLICT', '这条评论已变更，请重新发表');
              return;
            }
            let comment = previous?.comment;
            if (!comment) {
              comment = {
                ...input.data,
                author: '旅人 演示',
                is_mine: true,
                is_wish_owner_review: false,
                created_at: stamp(),
              };
              comments.unshift(comment);
            }
            // Keep the committed record; only the response is lost, so UUID retry is observable.
            if (scenario === 'character-interaction-error' && !characterCommentFailureDelivered) {
              characterCommentFailureDelivered = true;
              fail(res, 503, 'SERVICE_UNAVAILABLE', '响应暂不可达');
              return;
            }
            ok(res, { comment } satisfies CreateCharacterCommentData);
            return;
          }
          if (method === 'DELETE' && commentId && !reporting) {
            const index = comments.findIndex((item) => item.id === commentId && item.is_mine);
            if (index >= 0) {
              comments.splice(index, 1);
              removedCharacterComments.add(commentId);
            }
            ok(res, { deleted: true });
            return;
          }
        }
        fail(res, 405, 'METHOD_NOT_ALLOWED', '方法不支持');
        return;
      }
      const advancedCard = advancedCards.handle(method, path, body, creatorCards);
      if (advancedCard instanceof AdvancedCardFailure) {
        fail(res, advancedCard.status, advancedCard.code, advancedCard.message);
        return;
      }
      if (advancedCard) {
        ok(res, advancedCard);
        return;
      }
      const cardMod = cardMods.handle(method, path, url.searchParams, body, data.sessions);
      if (cardMod instanceof AdvancedCardFailure) {
        fail(res, cardMod.status, cardMod.code, cardMod.message);
        return;
      }
      if (cardMod) {
        ok(res, cardMod);
        return;
      }
      const creatorTestOpen = creatorTest.handleOpen(
        method,
        path,
        body,
        creatorCards,
        creatorTestContext()
      );
      if (creatorTestOpen instanceof CreatorTestFailure) {
        fail(res, creatorTestOpen.status, creatorTestOpen.code, creatorTestOpen.message);
        return;
      }
      if (creatorTestOpen) {
        ok(res, creatorTestOpen);
        return;
      }
      if (path === '/api/creator/analytics' && method === 'GET') {
        const input = CreatorAnalyticsQuerySchema.parse(Object.fromEntries(url.searchParams));
        if (scenario === 'creator-data-error' && !creatorAnalyticsFailureDelivered) {
          creatorAnalyticsFailureDelivered = true;
          fail(res, 503, 'preview_unavailable', '暂时没能读取创作数据');
        } else ok(res, makeCreatorAnalytics(input, api, scenario === 'creator-data-empty'));
        return;
      }
      if (path === '/api/creator/characters' && method === 'GET') {
        ok(res, {
          owner_user_id: creatorOwner,
          characters: [...creatorCards.values()].map(({ draft: _draft, ...card }) => card),
        });
        return;
      }
      if (path === '/api/creator/characters' && method === 'POST') {
        const input = CreateCreatorCharacterSchema.parse(body);
        const draft = input.draft ?? emptyCharacterDraft();
        if (!creatorCards.has(input.id))
          creatorCards.set(input.id, {
            id: input.id,
            owner_user_id: creatorOwner,
            name: draft.name,
            description: draft.description,
            tags: draft.tags,
            draft,
            cover_asset_id: input.cover_asset_id ?? null,
            cover_url: input.cover_asset_id
              ? (creatorCovers.get(input.cover_asset_id)?.image_url ?? null)
              : null,
            state: 'draft',
            visibility: 'private',
            review_status: 'not_submitted',
            review_message: null,
            revision: 1,
            submitted_revision: null,
            published_revision: null,
            approved_revision: null,
            created_at: stamp(),
            updated_at: stamp(),
          });
        ok(res, { character: creatorCards.get(input.id) });
        return;
      }
      const creatorMatch = path.match(
        /^\/api\/creator\/characters\/([^/]+)(?:\/(publish|visibility))?$/
      );
      if (creatorMatch) {
        const card = creatorCards.get(creatorMatch[1]!);
        // Soft delete mirrors production: repeat deletes succeed, later reads/writes are 404.
        if (method === 'DELETE' && !creatorMatch[2]) {
          if (card || deletedCreatorCards.has(creatorMatch[1]!)) {
            creatorCards.delete(creatorMatch[1]!);
            deletedCreatorCards.add(creatorMatch[1]!);
            ok(res, { deleted: true });
          } else fail(res, 404, 'NOT_FOUND', '角色不存在');
          return;
        }
        if (!card) {
          fail(res, 404, 'NOT_FOUND', '角色不存在');
          return;
        }
        const action = creatorMatch[2];
        if (method === 'GET' && !action) {
          ok(res, { character: card });
          return;
        }
        if (method === 'PATCH' && !action) {
          const input = SaveCreatorCharacterSchema.parse(body);
          if (input.expected_revision !== card.revision) {
            fail(res, 409, 'CONFLICT', '角色已在其他页面修改，请重新打开编辑器');
            return;
          }
          Object.assign(card, {
            draft: input.draft,
            name: input.draft.name,
            description: input.draft.description,
            tags: input.draft.tags,
            cover_asset_id: input.cover_asset_id,
            cover_url: input.cover_asset_id
              ? (creatorCovers.get(input.cover_asset_id)?.image_url ?? null)
              : null,
            review_status: 'not_submitted',
            review_message: null,
            submitted_revision: null,
            revision: card.revision + 1,
            updated_at: stamp(),
          });
          ok(res, { character: card });
          return;
        }
        if (
          (method === 'POST' && action === 'publish') ||
          (method === 'PUT' && action === 'visibility')
        ) {
          const input = (
            action === 'publish' ? PublishCreatorCharacterSchema : SetCreatorVisibilitySchema
          ).parse(body);
          if (scenario === 'creator-save-error' && !creatorFailureDelivered) {
            creatorFailureDelivered = true;
            fail(res, 503, 'UNAVAILABLE', '暂时未能发布，草稿已保留');
            return;
          }
          if (input.expected_revision !== card.revision) {
            fail(res, 409, 'CONFLICT', '版本已变化，请重试');
            return;
          }
          const missing = creatorPublishMissingFields(card.draft, card.cover_asset_id);
          if (missing.length) {
            fail(res, 400, 'INCOMPLETE', `请完成：${missing.join('、')}`);
            return;
          }
          if (input.visibility === 'public') {
            const requestEpoch = epoch;
            await delay(350);
            if (requestEpoch !== epoch) {
              fail(res, 409, 'scenario_changed', '预览场景已切换');
              return;
            }
            if (input.expected_revision !== card.revision) {
              fail(res, 409, 'CONFLICT', '角色已在审核期间修改，请重新提交');
              return;
            }
            const simulatedResult: unknown =
              scenario === 'creator-review-rejected' &&
              (!creatorReviewFailureDelivered || card.approved_revision !== null)
                ? { approved: false, reason: '描述中包含站外转账引导，请删除相关内容后重试。' }
                : scenario === 'creator-review-unavailable' && !creatorReviewFailureDelivered
                  ? { approved: 'true', reason: '模型回包格式错误' }
                  : { approved: true, reason: '角色资料完整，可以公开。' };
            creatorReviewFailureDelivered = true;
            const review = CreatorAiReviewResultSchema.safeParse(simulatedResult);
            if (!review.success) {
              fail(
                res,
                503,
                CREATOR_REVIEW_UNAVAILABLE_CODE,
                '审核暂时不可用，请稍后重试。原稿已保留。'
              );
              return;
            }
            if (!review.data.approved) {
              fail(res, 422, CREATOR_REVIEW_REJECTED_CODE, review.data.reason);
              return;
            }
          }
          Object.assign(card, {
            state: 'ready',
            visibility: input.visibility,
            review_status: input.visibility === 'public' ? 'approved' : 'not_submitted',
            submitted_revision: input.visibility === 'public' ? card.revision + 1 : null,
            approved_revision: input.visibility === 'public' ? card.revision + 1 : null,
            published_revision: card.revision + 1,
            revision: card.revision + 1,
          });
          const character = {
            id: card.id,
            name: card.name,
            description: card.description,
            avatar_url: card.cover_url ?? '',
            personality_tags: card.tags,
            greeting: card.draft.opening,
            author_name: '你的创作',
            creator_notes: '',
            is_featured: false,
          };
          const existing = data.characters.findIndex((item) => item.id === card.id);
          if (existing < 0) data.characters.push(character);
          else data.characters[existing] = character;
          const wishId =
            action === 'publish' &&
            typeof body === 'object' &&
            body !== null &&
            'wish_id' in body &&
            typeof body.wish_id === 'string'
              ? body.wish_id
              : null;
          const wishResponse =
            wishId && input.visibility === 'public'
              ? { wish_id: wishId, status: linkWishCard(wishId, card.id) ? 'linked' : 'not_linked' }
              : undefined;
          ok(res, { character: card, ...(wishResponse ? { wish_response: wishResponse } : {}) });
          return;
        }
      }
      if (path === '/api/creator/covers' && method === 'POST') {
        const input = CreatorCoverRequestSchema.parse(body);
        if (!creatorCovers.has(input.id))
          creatorCovers.set(input.id, {
            id: input.id,
            image_url: `${api}/assets/scene.svg?tone=1`,
            width: 768,
            height: 1024,
          });
        ok(res, { asset: creatorCovers.get(input.id) });
        return;
      }
      if (path.startsWith('/api/creator/covers/') && method === 'GET') {
        const asset = creatorCovers.get(path.split('/').pop()!);
        if (asset) ok(res, { asset });
        else fail(res, 404, 'NOT_FOUND', '封面不存在');
        return;
      }
      if (path.startsWith('/api/creator/presets/') && method === 'GET') {
        const id = path.slice('/api/creator/presets/'.length);
        const index = CREATOR_PRESET_IDS.findIndex((presetId) => presetId === id);
        if (index < 0) {
          fail(res, 404, 'NOT_FOUND', '找不到这套预设');
          return;
        }
        // Static author-provided assets, not user data or a production backend request.
        const content = await readFile(
          new URL(
            `../../backend/src/features/creator/presets/collection_${index + 1}.txt`,
            import.meta.url
          ),
          'utf8'
        );
        ok(res, { preset: { id, content } });
        return;
      }
      if (path === '/api/creator/polish' && method === 'POST') {
        const input = CreatorPolishRequestSchema.parse(body);
        res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8' });
        const draftText =
          input.target === 'opening'
            ? '书店即将打烊，门上的铜铃却在此刻轻响。林舟从书页间抬起眼，认出你时微微一顿。\n\n「我以为你已经忘了这个地方。」他合上书，把靠窗的椅子轻轻拉开。杯里的茶还温着，而他似乎有一句话等了很久。'
            : '## 角色与生活\n\n林舟经营一间旧书店。他记得常客偏爱的书，也记得那些没有说出口的告别。\n\n## 个性与矛盾\n\n他习惯用玩笑掩饰认真，越是在乎的人，越不肯把心意说得直白。平时做决定很果断，遇到重逢却会先整理桌角，再试探着问一句近况。\n\n## 与你的关系\n\n你们曾在这间书店相遇。多年之后，他保留的那本书仍夹着你写的纸条，但你的回应和选择始终由你决定。';
        if (scenario === 'creator-polish-stop') {
          res.flushHeaders();
          if (input.target === 'opening') {
            res.write(JSON.stringify({ type: 'delta', text: draftText.slice(0, 16) }) + '\n');
          }
          // Keep the stream open so the user's stop, rather than a timer, ends generation.
          streams.add(res);
          res.once('close', () => streams.delete(res));
          return;
        }
        for (let i = 0; i < draftText.length; i += 16) {
          res.write(`${JSON.stringify({ type: 'delta', text: draftText.slice(i, i + 16) })}\n`);
          await delay(12);
        }
        res.end(
          `${JSON.stringify(scenario === 'creator-polish-partial' ? { type: 'error', message: '这次润色未完整完成，可以采用已有内容后继续编辑。' } : { type: 'done' })}\n`
        );
        return;
      }
      if (path === '/api/characters/recommendation' && method === 'POST') {
        const input = LobbyRecommendationRequestSchema.parse(body);
        lobbyActions.push({
          action: input.action,
          request_id: input.request_id,
          expected_batch_id: input.expected_batch_id,
        });
        if (!lobbyEnabled()) {
          ok(res, lobbyDisabled);
          return;
        }
        if (
          input.action === 'refresh' &&
          scenario === 'lobby-rotation-error' &&
          !lobbyFailureDelivered
        ) {
          lobbyFailureDelivered = true;
          fail(res, 503, 'SERVICE_UNAVAILABLE', '这次没换成功，请再试一下');
          return;
        }
        const available = new Map(visibleLobbyCards().map((card) => [card.id, card]));
        const respond = (batch: LobbyRecommendationData) => {
          const character_ids = batch.character_ids.filter((id) => available.has(id));
          const head_ids = character_ids.slice(0, 12);
          ok(res, {
            ...batch,
            character_ids,
            head_ids,
            ...(input.include_head_cards
              ? { head_cards: head_ids.map((id) => available.get(id)!) }
              : {}),
          });
        };
        if (
          input.action === 'resume' &&
          lobbyPrevious &&
          input.expected_batch_id === lobbyPrevious.batch_id
        ) {
          respond(lobbyPrevious);
          return;
        }
        if (
          input.action === 'undo' &&
          lobbyCurrent &&
          lobbyPrevious &&
          input.expected_batch_id === lobbyCurrent.batch_id &&
          input.restore_batch_id === lobbyPrevious.batch_id &&
          lobbyNow() - Date.parse(lobbyCurrent.generated_at!) <= 30_000
        ) {
          const restored = lobbyPrevious;
          lobbyPrevious = lobbyCurrent;
          lobbyCurrent = { ...restored, previous_batch_id: null };
          respond(lobbyCurrent);
          return;
        }
        const canRefresh =
          input.action === 'refresh' && input.expected_batch_id === lobbyCurrent?.batch_id;
        const expired =
          input.action === 'open' &&
          lobbyCurrent?.expires_at &&
          Date.parse(lobbyCurrent.expires_at) <= lobbyNow();
        if (
          !lobbyCurrent ||
          (lobbyCurrent.batch_id !== input.request_id && (canRefresh || expired))
        ) {
          const ids = data.characters.filter((card) => !card.card_format).map((card) => card.id);
          // Deliberately deterministic UI fixture; production weighted selection has separate real tests.
          const offset = (lobbyBatchCount * 12) % Math.max(ids.length, 1);
          const ordered = [...ids.slice(offset), ...ids.slice(0, offset)];
          lobbyPrevious = lobbyCurrent;
          lobbyCurrent = {
            enabled: true,
            degraded: false,
            batch_id: input.request_id,
            generated_at: new Date(lobbyNow()).toISOString(),
            expires_at: new Date(lobbyNow() + 86400_000).toISOString(),
            character_ids: ordered,
            head_ids: ordered.slice(0, 12),
            previous_batch_id: lobbyPrevious?.batch_id ?? null,
          };
          lobbyBatchCount += 1;
          if (
            input.action === 'refresh' &&
            scenario === 'lobby-rotation-lost-response' &&
            !lobbyFailureDelivered
          ) {
            lobbyFailureDelivered = true;
            fail(res, 503, 'SERVICE_UNAVAILABLE', '批次响应暂时中断，请重试');
            return;
          }
        }
        respond(lobbyCurrent);
        return;
      }
      if (path === '/api/characters/recommendation/exposures' && method === 'POST') {
        const input = LobbyRecommendationExposuresSchema.parse(body);
        const batch = [lobbyCurrent, lobbyPrevious].find(
          (entry) => entry?.batch_id === input.batch_id
        );
        let accepted = 0;
        if (batch)
          for (const id of input.character_ids) {
            const key = `${input.batch_id}:${id}`;
            if (
              batch.character_ids.includes(id) &&
              data.characters.some((card) => card.id === id) &&
              !lobbyExposures.has(key)
            ) {
              lobbyExposures.set(key, {
                batch_id: input.batch_id,
                character_id: id,
                seen_at: new Date(lobbyNow()).toISOString(),
              });
              accepted += 1;
            }
          }
        ok(res, { accepted });
        return;
      }
      if (path === '/api/characters/latest-badge' || path === '/api/characters/latest-seen') {
        ok(res, { has_new: false });
        return;
      }
      const lobbyLists = /^\/api\/characters\/(directory|cards)$/.exec(path);
      if (lobbyLists && method === 'GET') {
        const query = Object.fromEntries(url.searchParams);
        const result =
          lobbyLists[1] === 'cards'
            ? lobbyCardsById(visibleLobbyCards(), query.ids)
            : lobbyDirectory(visibleLobbyCards(), query);
        if (result) ok(res, result);
        else fail(res, 400, 'BAD_REQUEST', '角色列表请求无效');
        return;
      }
      if (path === '/api/characters' && method === 'GET') {
        const sort = url.searchParams.get('sort');
        const head = sort === 'recommended' && url.searchParams.get('limit') === '12';
        const worldOnly = url.searchParams.get('format') === 'advanced';
        const cards = visibleLobbyCards().filter((card) =>
          worldOnly ? card.card_format : !head || !card.card_format
        );
        if (url.searchParams.has('ids')) {
          const ids = PublicLobbyHeadIdsSchema.safeParse(url.searchParams.get('ids'));
          if (!head || url.searchParams.getAll('ids').length !== 1 || !ids.success) {
            fail(res, 400, 'BAD_REQUEST', '首屏角色校准请求无效');
            return;
          }
          const byId = new Map(cards.map((card) => [card.id, card]));
          ok(res, { characters: ids.data.flatMap((id) => byId.get(id) ?? []) });
          return;
        }
        ok(res, { characters: head ? cards.slice(0, 12) : cards });
        return;
      }
      const publicCreatorPath = /^\/api\/creators\/([^/]+)\/characters$/.exec(path);
      if (publicCreatorPath && method === 'GET') {
        if (publicCreatorPath[1] !== publicCreatorFixture.id) {
          fail(res, 404, 'NOT_FOUND', '暂时无法查看该作者空间');
          return;
        }
        const cards = data.characters.filter((card) =>
          publicCreatorFixture.characterIds.includes(card.id)
        );
        // One card per fixture page exercises paging without manufacturing a large catalogue.
        const page = Number(url.searchParams.get('page') || 1);
        ok(res, {
          author_name: publicCreatorFixture.nickname,
          characters: cards.slice(page - 1, page).map((card) => {
            const { like_count, favorite_count } = characterSocialFor(card.id);
            return { ...card, like_count, favorite_count };
          }),
          page,
          has_more: page < cards.length,
        });
        return;
      }
      if (path.startsWith('/api/characters/') && method === 'GET') {
        const id = path.split('/').pop()!;
        const advancedDetail = advancedCards.detailOf(id, data.characters[0]!);
        if (advancedDetail) {
          ok(res, { character: advancedDetail });
          return;
        }
        const continuation = continuations.detailOf(id, continuationContext());
        if (continuation) {
          ok(res, { character: continuation });
          return;
        }
        const character = data.characters.find((item) => item.id === id);
        if (character) {
          const detail = publicCreatorFixture.characterIds.includes(character.id)
            ? {
                ...character,
                author_name: publicCreatorFixture.nickname,
                public_creator_id: publicCreatorFixture.id,
              }
            : character;
          ok(res, { character: detail });
        } else fail(res, 404, 'character_not_found', '角色不存在');
        return;
      }
      if (path === '/api/favorites/ids' && method === 'GET') {
        ok(res, { character_ids: [...favoriteIds] });
        return;
      }
      if (path === '/api/favorites' && method === 'GET') {
        ok(res, { characters: data.characters.filter((item) => favoriteIds.has(item.id)) });
        return;
      }
      if (path.startsWith('/api/favorites/') && ['PUT', 'DELETE'].includes(method)) {
        const id = path.split('/').pop()!;
        if (scenario === 'character-interaction-error' && !characterFavoriteFailureDelivered) {
          characterFavoriteFailureDelivered = true;
          fail(res, 503, 'SERVICE_UNAVAILABLE', '收藏暂时不可用');
          return;
        }
        if (method === 'PUT') favoriteIds.add(id);
        else favoriteIds.delete(id);
        ok(res, { favorite: { character_id: id, favorited: favoriteIds.has(id) } });
        return;
      }
      const customStyleResult = handleCustomReplyStyles(method, path, body, data.generation.config);
      if (customStyleResult) {
        if (customStyleResult.status < 300) {
          json(res, customStyleResult.status, { success: true, data: customStyleResult.data });
        } else {
          fail(
            res,
            customStyleResult.status,
            customStyleResult.code ?? 'BAD_REQUEST',
            customStyleResult.message ?? '请求无效'
          );
        }
        return;
      }
      if (path === '/api/v1/generation-config') {
        if (method === 'PATCH') {
          const patch = PatchGenerationConfigRequestSchema.parse(body);
          const styles = {
            ...data.generation.config.pref_reply_styles,
            ...patch.pref_reply_styles,
          };
          Object.assign(data.generation.config, patch, { pref_reply_styles: styles });
        } else if (method !== 'GET') {
          fail(res, 405, 'method_not_allowed', '方法不支持');
          return;
        }
        ok(res, data.generation);
        return;
      }
      if (path === '/api/v1/models/config' && method === 'GET') {
        ok(res, data.models);
        return;
      }
      if (path === '/api/v1/models/select' && method === 'POST') {
        const { model_id } = SelectModelRequestSchema.parse(body);
        const freeZone = selectFreeZonePreviewModel(data, model_id);
        if (freeZone === 'closed') {
          fail(res, 409, 'FREE_ZONE_UNAVAILABLE', '畅聊模型暂未开放');
          return;
        }
        if (freeZone === null && !selectPreviewModel(data, model_id)) {
          fail(res, 400, 'unknown_model', '预览模型不存在');
          return;
        }
        ok(res, {
          model_id,
          openrouter_model_id: data.models.selected_openrouter_model_id,
          provider: data.models.selected_provider,
          provider_model_id: data.models.selected_provider_model_id,
        });
        return;
      }
      const folderResult = chatFolders.handle(method, path, url, body, data.sessions);
      if (folderResult) {
        if (folderResult.status === 200) ok(res, folderResult.data);
        else
          fail(
            res,
            folderResult.status,
            folderResult.code ?? 'BAD_REQUEST',
            folderResult.message ?? '请求无效'
          );
        return;
      }
      if (path === '/api/v1/conversations') {
        if (method === 'POST') {
          if (typeof body !== 'object' || body === null || !('character_id' in body))
            throw new Error('invalid character');
          const advanced = advancedCards.openConversation(
            String(body.character_id),
            makeData(api).sessions[0]!
          );
          if (advanced) {
            data.sessions.push(advanced);
            ok(res, { session: advanced, messages: [] });
            return;
          }
          const continuation = continuations.detailOf(
            String(body.character_id),
            continuationContext()
          );
          const character =
            continuation ?? data.characters.find((item) => item.id === body.character_id);
          if (!character) {
            fail(res, 404, 'character_not_found', '角色不存在');
            return;
          }
          const session = {
            ...makeData(api).sessions[0]!,
            id: randomUUID(),
            character_id: character.id,
            title: character.name,
            message_count: 0,
            last_message_preview: null,
          };
          data.sessions.push(session);
          if (continuation) {
            const sample = makeData(api).messages;
            const inherited = continuations.fork(session.id, continuation.id, {
              user: sample[1]!,
              assistant: sample[2]!,
            });
            chatTools.adoptContinuation();
            memoryPanel.adoptContinuation();
            data.messages.push(...inherited);
            ok(res, {
              session,
              messages: inherited,
              continuation_share: continuations.shareOf(scenario, session) ?? undefined,
            });
            return;
          }
          const greeting: ChatMessage = {
            ...makeData(api).messages[0]!,
            id: randomUUID(),
            session_id: session.id,
            content: character.greeting,
          };
          data.messages.push(greeting);
          ok(res, { session, messages: [greeting] });
          return;
        }
      }
      if (path === '/api/v1/text-postprocess/versions' && method === 'POST') {
        const versions = (body as { versions?: number[] }).versions ?? [];
        ok(res, {
          found: versions.includes(1)
            ? [
                {
                  version: 1,
                  published_at: stamp(),
                  artifact: {
                    schema_version: 1,
                    policy_version: 1,
                    rich_reply_protocol: { version: 1, enabled: true },
                    rules: [],
                  },
                },
              ]
            : [],
          unavailable_versions: versions.filter((version) => version !== 1),
        });
        return;
      }
      if (path === '/api/v1/voice/config' && method === 'GET') {
        ok(res, voiceConfig);
        return;
      }
      if (/^\/api\/v1\/conversations\/[^/]+\/voice$/.test(path) && method === 'GET') {
        ok(res, { audio: [] });
        return;
      }
      const messageChangeMatch = path.match(
        /^\/api\/v1\/conversations\/([^/]+)\/messages\/([^/]+)$/
      );
      if (messageChangeMatch && method === 'PATCH') {
        const [, sessionId, messageId] = messageChangeMatch;
        const parsed = ChangeChatMessageRequestSchema.safeParse(body);
        if (!parsed.success) {
          fail(res, 400, 'BAD_REQUEST', '消息修改内容无效');
          return;
        }
        const current = currentConversationMessages(sessionId!);
        const message = current.find(
          (item) =>
            item.role === parsed.data.role &&
            (item.id === messageId ||
              item.id === `${messageId}:user` ||
              (item.role === 'user' &&
                current.some(
                  (reply) => reply.id === messageId && reply.turn_index === item.turn_index
                )))
        );
        const latest = Math.max(0, ...current.map((item) => item.turn_index));
        if (!message || message.turn_index < Math.max(1, latest - 9)) {
          fail(res, 409, 'message_change_not_allowed', '只能修改最近10轮消息');
          return;
        }
        if (current.some((item) => item.status === 'streaming')) {
          fail(res, 409, 'session_busy', '请等待回复完成');
          return;
        }
        if ((message.edit_version ?? 0) !== parsed.data.expected_version || message.deleted) {
          fail(res, 409, 'message_change_conflict', '这条消息已修改');
          return;
        }
        if (scenario === 'chat-edit-error' && !messageEditFailureDelivered) {
          messageEditFailureDelivered = true;
          fail(res, 503, 'INTERNAL_ERROR', '保存失败，内容已保留，请重试');
          return;
        }
        // 重新生成后，用户消息显示的是新版本号，存的还是原来那条
        const stored = data.messages.filter(
          (item) => item.session_id === sessionId && item.id === message.id
        );
        const saved = stored.find((item) => item.revision === message.revision) ?? stored.at(-1)!;
        const version = `${saved.id}:${saved.revision}`;
        if (saved.role === 'assistant' && !originalReplies.has(version))
          originalReplies.set(version, saved.content);
        saved.content =
          parsed.data.action === 'edit'
            ? parsed.data.content +
              (saved.role === 'assistant' && !advancedCards.owns(sessionId!, data.sessions)
                ? splitEditableReply(saved.content).protectedTail
                : '')
            : '';
        saved.deleted = parsed.data.action === 'delete';
        saved.edit_version = (saved.edit_version ?? 0) + 1;
        if (parsed.data.action === 'edit' && parsed.data.delete_following)
          for (const item of data.messages)
            if (item.session_id === sessionId && item.turn_index > saved.turn_index) {
              item.deleted = true;
              item.content = '';
            }
        ok(res, {
          session_id: sessionId,
          message_id: messageId,
          role: saved.role,
          content: saved.content,
          deleted: saved.deleted,
          edit_version: saved.edit_version,
        });
        return;
      }
      const versionsMatch = path.match(
        /^\/api\/v1\/conversations\/([^/]+)\/messages\/([^/]+)\/versions$/
      );
      if (versionsMatch && method === 'GET') {
        const [, sessionId, messageId] = versionsMatch;
        const replies = data.messages.filter(
          (item) => item.session_id === sessionId && item.role === 'assistant'
        );
        const shown = replies.filter((item) => item.id === messageId).at(-1);
        const written = replies
          .filter((item) => item.turn_index === shown?.turn_index && item.status !== 'streaming')
          .sort((a, b) => a.revision - b.revision)
          .flatMap((item) => [
            originalReplies.get(`${item.id}:${item.revision}`) ?? item.content,
            ...(item === shown || item.deleted ? [] : [item.content]),
          ]);
        ok(res, { versions: [...new Set(written.filter((text) => text.trim()))] });
        return;
      }
      const feedbackMatch = path.match(
        /^\/api\/v1\/conversations\/([^/]+)\/messages\/([^/]+)\/feedback$/
      );
      if (feedbackMatch && (method === 'GET' || method === 'PUT')) {
        const [, sessionId, messageId] = feedbackMatch;
        if (!data.sessions.some((session) => session.id === sessionId)) {
          fail(res, 404, 'NOT_FOUND', '对话不存在');
          return;
        }
        const message = currentConversationMessages(sessionId!).find(
          (item) => item.id === messageId && item.role === 'assistant'
        );
        const result = replyFeedback.handle(
          method,
          sessionId!,
          message,
          Number(url.searchParams.get('edit_version')),
          body,
          scenario === 'chat-like-error'
        );
        if (result.status === 200) ok(res, result.data);
        else fail(res, result.status, result.code!, result.message!);
        return;
      }
      const messageLikeMatch = path.match(
        /^\/api\/v1\/conversations\/([^/]+)\/messages\/([^/]+)\/like$/
      );
      if (messageLikeMatch && method === 'PUT') {
        const [, sessionId, messageId] = messageLikeMatch;
        const parsed = SetMessageLikeRequestSchema.safeParse(body);
        if (!parsed.success) {
          fail(res, 400, 'BAD_REQUEST', '点赞参数无效');
          return;
        }
        if (!data.sessions.some((session) => session.id === sessionId)) {
          fail(res, 404, 'session_not_found', '对话不存在');
          return;
        }
        const message = currentConversationMessages(sessionId!).find(
          (item) => item.id === messageId && item.role === 'assistant'
        );
        if (
          !message ||
          message.turn_index < 1 ||
          message.status !== 'complete' ||
          !message.content.trim()
        ) {
          fail(res, 409, 'reply_like_not_allowed', '这条回复暂时无法点赞');
          return;
        }
        const requestEpoch = epoch;
        await delay(200);
        if (requestEpoch !== epoch) {
          fail(res, 409, 'scenario_changed', '预览场景已切换');
          return;
        }
        if (scenario === 'chat-like-error' && !messageLikeFailureDelivered) {
          messageLikeFailureDelivered = true;
          fail(res, 503, 'INTERNAL_ERROR', '点赞暂时没能保存');
          return;
        }
        const key = `${sessionId}:${messageId}`;
        if (parsed.data.liked) messageLikes.add(key);
        else messageLikes.delete(key);
        ok(res, { session_id: sessionId, message_id: messageId, liked: parsed.data.liked });
        return;
      }
      const advancedChat = advancedCards.handleChat(method, path, body, data.sessions);
      if (advancedChat) {
        ok(res, advancedChat);
        return;
      }
      const conversationMatch = path.match(
        /^\/api\/v1\/conversations\/([^/]+)(?:\/(messages|regenerate|cancel|first-token|branch))?$/
      );
      if (conversationMatch) {
        const [, id, action] = conversationMatch;
        const session = data.sessions.find((item) => item.id === id);
        if (!session) {
          fail(res, 404, 'session_not_found', '对话不存在');
          return;
        }
        if (!action && method === 'PATCH') {
          const patch = body as UpdateConversationRequest;
          if (
            !patch ||
            typeof patch !== 'object' ||
            ('title' in patch && patch.title !== null && typeof patch.title !== 'string') ||
            (patch.pinned !== undefined && typeof patch.pinned !== 'boolean') ||
            ('folder_id' in patch &&
              patch.folder_id !== null &&
              typeof patch.folder_id !== 'string') ||
            (!('title' in patch) && patch.pinned === undefined && !('folder_id' in patch))
          ) {
            fail(res, 400, 'BAD_REQUEST', '会话参数无效');
            return;
          }
          if ('title' in patch) {
            session.title =
              patch.title?.trim().slice(0, 60) ||
              data.characters.find((character) => character.id === session.character_id)?.name ||
              '新的对话';
          }
          if (patch.pinned !== undefined) session.pinned_at = patch.pinned ? stamp() : null;
          if ('folder_id' in patch) {
            if (patch.folder_id && !chatFolders.has(patch.folder_id)) {
              fail(res, 404, 'folder_not_found', '分组不存在');
              return;
            }
            session.folder_id = patch.folder_id ?? null;
          }
          session.updated_at = stamp();
          ok(res, { session } satisfies UpdateConversationData);
          return;
        }
        if (!action && method === 'DELETE') {
          data.sessions = data.sessions.filter((item) => item.id !== id);
          ok(res, { id: session.id } satisfies DeleteConversationData);
          return;
        }
        if (!action && method === 'GET') {
          const before = url.searchParams.get('before_turn_index');
          ok(res, conversationPage(session, before ? Number(before) : undefined));
          return;
        }
        if (action === 'branch' && method === 'POST') {
          const parsed = ForkConversationRequestSchema.safeParse(body);
          if (!parsed.success) {
            fail(res, 400, 'BAD_REQUEST', '分支参数无效');
            return;
          }
          const { message_id: messageId, request_id: requestId } = parsed.data;
          const previous = branchRequests.get(requestId);
          if (previous) {
            if (previous.sourceSessionId !== id || previous.messageId !== messageId) {
              fail(res, 409, 'branch_request_conflict', '请重新选择分支起点');
              return;
            }
            ok(
              res,
              conversationPage(data.sessions.find((item) => item.id === previous.sessionId)!)
            );
            return;
          }
          const source = currentConversationMessages(session.id);
          const anchor = source.find(
            (message) => message.id === messageId && message.role === 'assistant'
          );
          if (
            !anchor ||
            anchor.turn_index < 1 ||
            anchor.status !== 'complete' ||
            !anchor.content.trim()
          ) {
            fail(res, 409, 'branch_not_allowed', '请从已完成的回复开启分支');
            return;
          }
          const selected = source.filter(
            (message) => message.turn_index > 0 && message.turn_index <= anchor.turn_index
          );
          const keepTurns = [...new Set(selected.map((message) => message.turn_index))].slice(-50);
          const now = stamp();
          const branch: ChatSession = {
            ...session,
            id: randomUUID(),
            title: `分支 · ${(session.title ?? '新的对话').replace(/^分支 · /, '')}`,
            branch: {
              source_session_id: session.id,
              source_turn_index: anchor.turn_index,
              inherited_turns: keepTurns.length,
            },
            message_count: keepTurns.length * 2,
            pinned_at: null,
            last_message_at: now,
            last_message_preview: anchor.content,
            created_at: now,
            updated_at: now,
          };
          data.sessions.push(branch);
          const opening = source.find((message) => message.turn_index === 0);
          if (opening)
            data.messages.push({ ...opening, id: `opening:${branch.id}`, session_id: branch.id });
          data.messages.push(
            ...selected
              .filter((message) => keepTurns.includes(message.turn_index))
              .map((message) => ({
                ...message,
                inherited: true,
                session_id: branch.id,
                turn_index: keepTurns.indexOf(message.turn_index) + 1,
              }))
          );
          branchRequests.set(requestId, {
            sourceSessionId: session.id,
            messageId,
            sessionId: branch.id,
          });
          if (scenario === 'chat-branch-error' && !branchFailureDelivered) {
            branchFailureDelivered = true;
            fail(res, 503, 'INTERNAL_ERROR', '分支暂时没能打开，请重试');
            return;
          }
          ok(res, conversationPage(branch));
          return;
        }
        if (action === 'first-token' && method === 'POST') {
          ok(res, { recorded: true });
          return;
        }
        if (action === 'cancel' && method === 'POST') {
          const message = [...data.messages]
            .reverse()
            .find((item) => item.session_id === id && item.role === 'assistant');
          if (message?.status === 'streaming') {
            message.status = 'interrupted';
            message.finish_reason = 'user_cancelled';
          }
          ok(res, { message });
          return;
        }
        if (method === 'POST' && (action === 'messages' || action === 'regenerate')) {
          if (scenario === 'no-balance') {
            fail(res, 402, 'insufficient_balance', '星尘余额不足');
            return;
          }
          const creatorTestBlock = creatorTest.checkTurn(
            session,
            action,
            body,
            currentConversationMessages(session.id)
          );
          if (creatorTestBlock) {
            fail(res, creatorTestBlock.status, creatorTestBlock.code, creatorTestBlock.message);
            return;
          }
          if (action === 'messages' && isPreviewGuest(req)) {
            if (previewGuest.turns >= previewGuest.limit) {
              fail(res, 403, 'guest_turn_limit', '游客已经聊满了，注册后接着聊');
              return;
            }
            previewGuest.turns += 1;
          }
          const parsed =
            typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {};
          // 高级卡点开场白：只认编号，原文由服务端取
          const opening = advancedCards.opening(session, parsed.opening_index);
          if (opening) parsed.content = opening;
          if (
            action === 'messages' &&
            (typeof parsed.content !== 'string' || !parsed.content.trim()) &&
            !(parsed.continue_story === true && advancedCards.owns(session.id, data.sessions))
          )
            throw new Error('empty message');
          // 高级卡续写：新内容接在最后一条回复后面，存成新版本
          const existing = currentConversationMessages(session.id);
          const continued =
            parsed.continue_reply === true
              ? (existing.filter((item) => item.role === 'assistant' && !item.deleted).at(-1)
                  ?.content ?? '')
              : '';
          // 与真实后端一致：新的一轮接着用过的编号往后编；重新生成的是没删掉的最后一轮
          const turn =
            action === 'messages'
              ? Math.max(0, ...existing.map((item) => item.turn_index)) + 1
              : (existing.filter((item) => !item.deleted).at(-1)?.turn_index ?? 0);
          const userId = action === 'messages' ? randomUUID() : null;
          if (userId)
            data.messages.push({
              ...makeData(api).messages[1]!,
              id: userId,
              session_id: session.id,
              turn_index: turn,
              content: String(parsed.content),
            });
          const message: ChatMessage = {
            ...makeData(api).messages[2]!,
            id: randomUUID(),
            session_id: session.id,
            turn_index: turn,
            revision:
              action === 'regenerate'
                ? Math.max(
                    1,
                    ...data.messages
                      .filter((item) => item.session_id === id && item.turn_index === turn)
                      .map((item) => item.revision)
                  ) + 1
                : 1,
            content: continued,
            status: 'streaming',
            finish_reason: null,
            model_id:
              scenario === 'chat-surplus-fallback'
                ? 'preview-light'
                : data.models.selected_model_id,
          };
          data.messages.push(message);
          const keepsThinking = data.models.selected_model_id === FREE_ZONE_KEEPS_THINKING_ID;
          const currentEpoch = epoch;
          const write = (event: ConversationStreamEvent) => {
            if (!res.destroyed && !res.writableEnded)
              res.write(`data: ${JSON.stringify(event)}\n\n`);
          };
          res.writeHead(200, {
            'Content-Type': 'text/event-stream',
            Connection: 'keep-alive',
            'X-Accel-Buffering': 'no',
          });
          streams.add(res);
          res.on('close', () => streams.delete(res));
          write({
            type: 'start',
            requested_model_id: data.models.selected_model_id,
            turn_index: turn,
            revision: message.revision,
            user_message_id: userId,
            assistant_message_id: message.id,
            // 畅聊免费模型的思考过程一律显示；关不掉思考的那个，开关关着也照样吐思考
            thinking_enabled: parsed.thinking_enabled !== false || keepsThinking,
            ...(continued ? { continued_reply: continued } : {}),
            // A short frozen budget reaches the browser deadline without a slow test.
            ...(scenario === 'chat-late-first-token' ? { first_token_deadline_ms: 1_000 } : {}),
          });
          await delay(150);
          if (parsed.thinking_enabled !== false || keepsThinking)
            write({ type: 'reasoning', text: '沿着当前故事线，准备一个自然的回应。' });
          await (holdingReplies
            ? Promise.race([repliesReleased, delay(holdCapMs)])
            : delay(
                scenario === 'chat-slow' || scenario === 'chat-surplus-fallback'
                  ? 2200
                  : scenario === 'chat-late-first-token'
                    ? 2500
                    : 700
              ));
          // 与真实后端一致：浏览器离开（断流）不终止生成，只有取消 / 重置才停
          if (currentEpoch !== epoch || message.status !== 'streaming') {
            if (!res.writableEnded) res.end();
            return;
          }
          const asked =
            currentConversationMessages(session.id)
              .filter((item) => item.role === 'user' && item.turn_index <= turn)
              .at(-1)?.content ?? '';
          // 切场景会清掉整段对话；要先写成几版再失败一次的，用这句话触发
          const failsOnce = asked === '这一轮写不出来';
          if (scenario === 'chat-error' || scenario === 'chat-partial-error' || failsOnce) {
            if (scenario === 'chat-partial-error') {
              message.content = '旅人已经说出口的话会留在这里。';
              write({ type: 'delta', text: message.content });
            }
            message.status = scenario === 'chat-partial-error' ? 'interrupted' : 'failed';
            message.error_code = 'upstream_error';
            write({ type: 'error', code: 'upstream_error', message: '本次回复暂未完成，请重试' });
          } else {
            const scripted = advancedCards.reply(session, asked, Boolean(continued));
            for (const text of scripted ?? [
              '「那就出发吧。」',
              '旅人轻轻合上地图，',
              '把下一步的选择留给你。',
            ]) {
              if (currentEpoch !== epoch || message.status !== 'streaming') break;
              message.content += text;
              write({ type: 'delta', text });
              await delay(scripted ? 25 : 170);
            }
            if (message.status === 'streaming') {
              message.status = 'complete';
              message.finish_reason = 'stop';
            }
            if (action === 'messages') {
              session.message_count += 2;
              if (message.status === 'complete') onboardingRounds += 1;
            }
            session.last_message_preview = message.content;
            write({
              type: 'done',
              assistant_message_id: message.id,
              status: message.status,
              finish_reason: message.finish_reason,
            });
          }
          res.end();
          streams.delete(res);
          return;
        }
      }
      if (path === '/api/image-plaza/config' && method === 'GET') {
        ok(res, data.imageConfig);
        return;
      }
      if (path === '/api/image-plaza/feed' && method === 'GET') {
        ok(res, {
          ...plazaFeedFixture(data.works, url, scenario === 'image-masonry'),
          tags: data.imageConfig.tags,
        });
        return;
      }
      if (path === '/api/image-plaza/feed/tag-counts' && method === 'GET') {
        ok(res, {
          counts: Object.fromEntries(
            data.imageConfig.tags.map((tag, index) => [tag.id, Math.max(1, 12 - index)])
          ),
        });
        return;
      }
      if (path.startsWith('/api/image-plaza/works/') && method === 'GET') {
        const work = data.works.find((item) => item.id === path.split('/').pop());
        if (work) ok(res, { work });
        else fail(res, 404, 'work_not_found', '作品不存在');
        return;
      }
      if (path === '/api/image-plaza/references' && method === 'POST') {
        // 参考图上传：返回固定的虚构图片，不保存上传内容
        ok(res, {
          artifact: {
            id: randomUUID(),
            image_url: `${api}/assets/scene.svg`,
            width: 768,
            height: 1024,
          },
        });
        return;
      }
      if (path === '/api/image-plaza/conversations') {
        if (method === 'GET') {
          ok(res, { conversations: data.studios });
          return;
        }
        if (method === 'POST') {
          const sourceId =
            typeof body === 'object' && body !== null && 'source_work_id' in body
              ? body.source_work_id
              : undefined;
          const source =
            typeof sourceId === 'string'
              ? data.works.find((item) => item.id === sourceId)
              : undefined;
          const studio = ImagePlazaConversationSchema.parse({
            ...makeData(api).studios[0],
            id: randomUUID(),
            title: source ? `同款 · ${source.title}` : '新建影像创作',
            snapshot: source?.snapshot ?? null,
          });
          data.studios.push(studio);
          ok(res, { conversation: studio });
          return;
        }
      }
      if (path === '/api/image-plaza/quotes' && method === 'POST') {
        const quote = ImagePlazaQuoteRequestSchema.parse(body);
        const credits = quote.resolution === '2K' ? 40 : 20;
        const quote_id = randomUUID();
        quotes.set(quote_id, { credits, expiresAt: Date.now() + 60_000 });
        ok(res, {
          ...quote,
          quote_id,
          credits,
          expires_at: new Date(Date.now() + 60_000).toISOString(),
        });
        return;
      }
      if (path === '/api/image-plaza/video-quotes' && method === 'POST') {
        const quote = VideoPlazaQuoteRequestSchema.parse(body);
        const credits =
          quote.duration_s === 10 ? 80 : quote.resolution.toLowerCase() === '1080p' ? 60 : 40;
        const quoteId = randomUUID();
        videoQuotes.set(quoteId, {
          credits,
          expiresAt: Date.now() + 60_000,
          params: quote,
        });
        ok(res, {
          ...quote,
          quote_id: quoteId,
          credits,
          expires_at: new Date(Date.now() + 60_000).toISOString(),
        });
        return;
      }
      if (path === '/api/image-plaza/playback-observations' && method === 'POST') {
        ok(res, { accepted: true });
        return;
      }
      const videoArtifactMatch = path.match(
        /^\/api\/image-plaza\/video-artifacts\/([^/]+)\/(playback|download)$/
      );
      if (videoArtifactMatch && method === 'GET') {
        const artifact = [...videoAttempts.values()]
          .map((a) => a.artifact)
          .find((a) => a?.id === videoArtifactMatch[1]);
        const work = data.works.find(
          (w) => w.media_type === 'video' && w.artifact_id === videoArtifactMatch[1]
        );
        if (!artifact && (!work || work.media_type !== 'video')) {
          fail(res, 404, 'NOT_FOUND', '视频不存在');
          return;
        }
        if (videoArtifactMatch[2] === 'download') {
          ok(res, {
            status: 'ready',
            download_url: `${api}/assets/video-preview.mp4`,
            expires_at: new Date(Date.now() + 900_000).toISOString(),
          });
          return;
        }
        ok(res, {
          artifact_id: videoArtifactMatch[1],
          poster_url:
            artifact?.poster_url ?? (work?.media_type === 'video' ? work.poster_url : null),
          playback: {
            format: 'hls',
            play_url: `${api}/assets/plaza-video/master.m3u8`,
            expires_at: new Date(Date.now() + 900_000).toISOString(),
          },
        });
        return;
      }
      const videoAttemptMatch = path.match(/^\/api\/image-plaza\/video-attempts\/([^/]+)$/);
      if (videoAttemptMatch && method === 'GET') {
        const attempt = videoAttempts.get(videoAttemptMatch[1]!);
        if (attempt) ok(res, { attempt });
        else fail(res, 404, 'video_attempt_not_found', '视频任务不存在');
        return;
      }
      if (
        /^\/api\/image-plaza\/image-artifacts\/[^/]+\/video-reference$/.test(path) &&
        method === 'POST'
      ) {
        ok(res, {
          artifact: {
            id: randomUUID(),
            image_url: `${api}/assets/scene.svg`,
            width: 768,
            height: 1024,
          },
        });
        return;
      }
      const studioMatch = path.match(
        /^\/api\/image-plaza\/conversations\/([^/]+)(?:\/(attempts|video-attempts))?$/
      );
      if (studioMatch) {
        const studio = data.studios.find((item) => item.id === studioMatch[1]);
        if (!studio) {
          fail(res, 404, 'conversation_not_found', '创作不存在');
          return;
        }
        if (method === 'GET' && !studioMatch[2]) {
          ok(res, { conversation: studio });
          return;
        }
        if (method === 'POST' && studioMatch[2] === 'attempts') {
          const input = SubmitImagePlazaAttemptRequestSchema.parse(body);
          const previous = imageKeys.get(input.idempotency_key);
          if (previous) {
            ok(res, { attempt: previous });
            return;
          }
          const quote = quotes.get(input.quote_id);
          if (!quote || quote.expiresAt < Date.now()) {
            fail(res, 409, 'quote_expired', '请重新报价');
            return;
          }
          if (data.wallet.main_credits < quote.credits) {
            fail(res, 402, 'insufficient_balance', '星尘余额不足');
            return;
          }
          const attempt: ImagePlazaAttempt = {
            id: randomUUID(),
            conversation_id: studio.id,
            status: 'generating',
            quote_credits: quote.credits,
            error_code: null,
            artifacts: [],
            created_at: stamp(),
            updated_at: stamp(),
          };
          studio.messages.push(
            {
              id: randomUUID(),
              role: 'user',
              content: input.prompt,
              media_type: 'image',
              attempt: null,
              video_attempt: null,
              created_at: stamp(),
            },
            {
              id: randomUUID(),
              role: 'assistant',
              content: '',
              media_type: 'image',
              attempt,
              video_attempt: null,
              created_at: stamp(),
            }
          );
          studio.snapshot = {
            ...input,
            reference_artifact_id: input.reference_artifact_id ?? null,
            style: 'None',
          };
          pendingImages.set(attempt.id, {
            readyAt: Date.now() + 650,
            failed: scenario === 'image-error',
            attempt,
          });
          imageKeys.set(input.idempotency_key, attempt);
          ok(res, { attempt });
          return;
        }
        if (method === 'POST' && studioMatch[2] === 'video-attempts') {
          const input = SubmitVideoPlazaAttemptRequestSchema.parse(body);
          const quote = videoQuotes.get(input.quote_id);
          if (!quote || quote.expiresAt < Date.now()) {
            fail(res, 409, 'quote_expired', '请重新报价');
            return;
          }
          const attempt: VideoPlazaAttempt = {
            id: randomUUID(),
            conversation_id: studio.id,
            status: 'ready',
            error_code: null,
            quote_credits: quote.credits,
            params: {
              ...quote.params,
              reference_artifact_id: input.reference_artifact_id ?? null,
            },
            artifact: {
              id: randomUUID(),
              playback: {
                format: 'hls',
                play_url: `${api}/assets/plaza-video/master.m3u8`,
                expires_at: new Date(Date.now() + 900_000).toISOString(),
              },
              poster_url: `${api}/assets/scene.svg?tone=1`,
              width: 1280,
              height: 720,
              duration_ms: quote.params.duration_s * 1000,
            },
            created_at: stamp(),
            updated_at: stamp(),
          };
          studio.messages.push(
            {
              id: randomUUID(),
              role: 'user',
              content: input.prompt,
              media_type: 'video',
              attempt: null,
              video_attempt: null,
              created_at: stamp(),
            },
            {
              id: randomUUID(),
              role: 'assistant',
              content: '生成完成',
              media_type: 'video',
              attempt: null,
              video_attempt: attempt,
              created_at: stamp(),
            }
          );
          studio.snapshot = { prompt: input.prompt, ...attempt.params };
          videoAttempts.set(attempt.id, attempt);
          data.wallet.main_credits -= quote.credits;
          data.wallet.credits -= quote.credits;
          data.wallet.total_credits -= quote.credits;
          ok(res, { attempt });
          return;
        }
      }
      if (unhandled.length < 100) unhandled.push(`${method} ${path}`);
      fail(res, 501, 'preview_route_missing', `预览尚未实现 ${method} ${path}`);
    } catch {
      if (!res.headersSent)
        fail(res, 400, 'invalid_preview_request', '请求不符合共享契约，请更新 fixture');
      else res.end();
    }
  });
  server.requestTimeout = 15_000;
  server.headersTimeout = 10_000;
  return { server, reset };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const apiPort = Number(process.env.ST_UI_API_PORT ?? 3121);
  const appPort = Number(process.env.ST_UI_APP_PORT ?? 3120);
  const { server } = createPreviewServer(apiPort, appPort);
  server.listen(apiPort, HOST, () => console.log(`UI fixtures: http://${HOST}:${apiPort}`));
}
