/**
 * 对话页生图：配置、整段对话的图、一条回复画过的全部图、选哪张显示、受理一张。
 *
 * 受理只做校验、报价和落一条「在画」，立刻返回；画图在进程内后台跑，前端轮询列表拿结果，
 * 用户照常聊天。扣费在图存好之后（features/chat-image/run.ts）。
 */
import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  ChooseReplyImageRequestSchema,
  CreateReplyImageRequestSchema,
  fail,
  ok,
  RecordChatImageIntroRequestSchema,
} from '@miniapp/shared';
import type {
  ChatImageIntro,
  ChooseReplyImageData,
  CreateReplyImageData,
  GetChatImageConfigData,
  GetReplyImageVersionsData,
  GetSessionReplyImagesData,
  InsufficientBalanceErrorResponse,
  RecordChatImageIntroData,
} from '@miniapp/shared';
import { requireProductAuth } from '../middleware/product-auth.js';
import { getOrCreateDbUser } from '../lib/user.js';
import { requestLogger } from '../lib/logger.js';
import {
  ChatReplyImageRepository,
  type OpenChatImageResult,
} from '../infrastructure/repositories/ChatReplyImageRepository.js';
import { ChatSessionRepository } from '../infrastructure/repositories/ChatSessionRepository.js';
import { ConversationHistoryRepository } from '../infrastructure/repositories/ConversationHistoryRepository.js';
import {
  emptyFreeTrialQuota,
  FeatureFreeTrialRepository,
} from '../infrastructure/repositories/FeatureFreeTrialRepository.js';
import { readChatImageRuntime } from '../features/chat-image/config.js';
import { readChatImageIntro, recordChatImageIntro } from '../features/chat-image/intro.js';
import { priceChatImage, type ChatImagePrice } from '../features/chat-image/pricing.js';
import { runChatImage } from '../features/chat-image/run.js';
import { storyText } from '../features/chat-image/scene.js';
import { toReplyImages, toReplyImageStates } from '../features/chat-image/state.js';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

async function priceOrNull(
  request: FastifyRequest,
  userId: string,
  credits: number
): Promise<ChatImagePrice | null> {
  try {
    return await priceChatImage(userId, credits);
  } catch (err) {
    requestLogger(request.log, 'chat_image').sys.error(
      { err, event: 'chat_image.price.read_failed' },
      '读取会员状态失败，暂不受理画图'
    );
    return null;
  }
}

/** 引导只是附加项，读不到就按不引导处理，不拖垮报价。 */
async function introOrNull(
  request: FastifyRequest,
  userId: string,
  freeTrialsRemaining: number
): Promise<ChatImageIntro | null> {
  try {
    return await readChatImageIntro(userId, freeTrialsRemaining);
  } catch (err) {
    requestLogger(request.log, 'chat_image').sys.warn(
      { err, event: 'chat_image.intro.read_failed' },
      '读取画图引导状态失败，这次不引导'
    );
    return null;
  }
}

async function recordIntroEvent(request: FastifyRequest, reply: FastifyReply) {
  if (!request.user) return reply.status(401).send(fail('UNAUTHORIZED', 'Unauthorized'));
  const body = RecordChatImageIntroRequestSchema.safeParse(request.body);
  if (!body.success) return reply.status(400).send(fail('BAD_REQUEST', '参数不正确'));
  const dbUser = await getOrCreateDbUser(request.user);
  await recordChatImageIntro(dbUser.id, body.data.event);
  requestLogger(request.log, 'chat_image').biz.info(
    { event: 'chat_image.intro.recorded', action: body.data.event },
    '画图入口引导'
  );
  return reply.send(ok<RecordChatImageIntroData>({ recorded: true }));
}

const VIP_UNAVAILABLE = fail('VIP_STATUS_UNAVAILABLE', 'VIP 状态暂时无法确认，请稍后重试');

const sessions = new ChatSessionRepository();
const history = new ConversationHistoryRepository();
const images = new ChatReplyImageRepository();
const freeTrials = new FeatureFreeTrialRepository();

type OpenRefusal = Exclude<OpenChatImageResult, { status: 'opened' }>;

function replyNotOpened(reply: FastifyReply, result: OpenRefusal) {
  switch (result.status) {
    case 'already_generating':
      return reply.status(409).send(fail('CONFLICT', '这条回复正在画'));
    case 'too_many':
      return reply.status(409).send(fail('CHAT_IMAGE_BUSY', '已经有几张在画了，等画好再来'));
    case 'bad_base':
      return reply.status(400).send(fail('BAD_REQUEST', '那张图已经不在了'));
    case 'insufficient': {
      const response: InsufficientBalanceErrorResponse = {
        error: {
          message: `Insufficient credits: have ${result.available}, need ${result.required}`,
          type: 'insufficient_balance',
          credits_required: result.required,
          credits_available: result.available,
        },
      };
      return reply.status(402).send(response);
    }
  }
}

/** 已登录、编号合法、会话是本人的才返回会话；否则已经回了错误，调用方直接结束。 */
async function ownedSession(request: FastifyRequest, reply: FastifyReply) {
  if (!request.user) {
    await reply.status(401).send(fail('UNAUTHORIZED', 'Unauthorized'));
    return null;
  }
  const { sessionId, messageId } = request.params as { sessionId: string; messageId?: string };
  // 开场白（opening:<id>）和玩家消息（<id>:user）不是合法 UUID，在这里就挡掉
  if (![sessionId, messageId ?? sessionId].every((id) => UUID_PATTERN.test(id))) {
    await reply.status(400).send(fail('BAD_REQUEST', '会话或消息 ID 无效'));
    return null;
  }
  const dbUser = await getOrCreateDbUser(request.user);
  const session = await sessions.getSession(sessionId, dbUser.id);
  if (!session) await reply.status(404).send(fail('NOT_FOUND', '这段对话不存在'));
  return session;
}

/** 大图页打开时才取：一条回复画好过的全部图，先画的在前。 */
async function listVersions(request: FastifyRequest, reply: FastifyReply) {
  if (!(await ownedSession(request, reply))) return reply;
  const { sessionId, messageId } = request.params as { sessionId: string; messageId: string };
  const rows = (await images.listBySession(sessionId)).filter(
    (row) => row.message_id === messageId
  );
  return reply.send(ok<GetReplyImageVersionsData>({ images: await toReplyImages(rows, images) }));
}

async function chooseShown(request: FastifyRequest, reply: FastifyReply) {
  const body = ChooseReplyImageRequestSchema.safeParse(request.body ?? {});
  if (!body.success) return reply.status(400).send(fail('BAD_REQUEST', '图片 ID 无效'));
  if (!(await ownedSession(request, reply))) return reply;
  const { sessionId, messageId } = request.params as { sessionId: string; messageId: string };
  const imageId = body.data.image_id;
  if (!(await images.choose({ sessionId, messageId, imageId })))
    return reply.status(404).send(fail('NOT_FOUND', '那张图已经不在了'));
  requestLogger(request.log, 'chat_image').biz.info(
    { event: 'chat_image.shown_changed', imageId },
    '玩家换了回复下面显示的图'
  );
  return reply.send(ok<ChooseReplyImageData>({ image_id: imageId }));
}

async function acceptChatImage(request: FastifyRequest, reply: FastifyReply) {
  if (!request.user) return reply.status(401).send(fail('UNAUTHORIZED', 'Unauthorized'));
  const log = requestLogger(request.log, 'chat_image');
  const { sessionId, messageId } = request.params as { sessionId: string; messageId: string };
  // 开场白（opening:<id>）和玩家消息（<id>:user）不是合法 UUID，在这里就挡掉
  if (!UUID_PATTERN.test(sessionId) || !UUID_PATTERN.test(messageId))
    return reply.status(400).send(fail('BAD_REQUEST', '这条内容不能画'));
  const body = CreateReplyImageRequestSchema.safeParse(request.body ?? {});
  if (!body.success) return reply.status(400).send(fail('BAD_REQUEST', '画面要求太长，一句话就好'));
  const runtime = await readChatImageRuntime();
  if (!runtime) return reply.status(503).send(fail('CHAT_IMAGE_UNAVAILABLE', '画图暂时用不了'));

  const dbUser = await getOrCreateDbUser(request.user);
  const session = await sessions.getSession(sessionId, dbUser.id);
  if (!session) return reply.status(404).send(fail('NOT_FOUND', '这段对话不存在'));
  if (session.creator_test) return reply.status(400).send(fail('BAD_REQUEST', '试聊里不能画图'));

  const [turn, refused, price] = await Promise.all([
    history.findCurrentTurnById(sessionId, messageId),
    images.isRefused(messageId),
    priceOrNull(request, dbUser.id, runtime.config.price_credits),
  ]);
  if (!price) return reply.status(503).send(VIP_UNAVAILABLE);
  const replyText = turn?.assistant_reply ?? '';
  if (!turn || turn.status === 'streaming' || !storyText(replyText))
    return reply.status(404).send(fail('NOT_FOUND', '这条回复不存在或还没有内容'));
  if (refused) return reply.status(422).send(fail('CHAT_IMAGE_REFUSED', '这条回复画不了'));

  const imageId = randomUUID();
  const customText = body.data.custom_text || null;
  const baseImageId = body.data.base_image_id ?? null;
  const opened = await images.open({
    imageId,
    userId: dbUser.id,
    sessionId,
    messageId,
    customText,
    baseImageId,
    price: price.quote.payableCredits,
    priceSnapshot: price.snapshot,
  });
  if (opened.status !== 'opened') return replyNotOpened(reply, opened);
  log.biz.info(
    {
      event: 'chat_image.accepted',
      imageId,
      billingMode: opened.billingMode,
      quotedCredits: opened.billingMode === 'paid' ? price.quote.payableCredits : 0,
      hasCustomText: customText !== null,
      hasBase: baseImageId !== null,
    },
    '受理对话画图'
  );

  // 故意不 await：响应立刻返回，用户接着聊；后台自己写回结果，不会抛错
  void runChatImage({
    imageId,
    userId: dbUser.id,
    sessionId,
    messageId,
    characterId: session.character_id,
    turnIndex: turn.turn_index,
    userInput: turn.user_input ?? '',
    reply: replyText,
    customText,
    baseImageId,
    runtime,
    log,
  });
  return reply
    .status(202)
    .send(ok<CreateReplyImageData>({ image_id: imageId, message_id: messageId }));
}

export default async function chatImageRoutes(app: FastifyInstance) {
  app.get(
    '/api/v1/chat-image/config',
    { preHandler: [requireProductAuth] },
    async (request, reply) => {
      if (!request.user) return reply.status(401).send(fail('UNAUTHORIZED', 'Unauthorized'));
      const runtime = await readChatImageRuntime();
      if (!runtime) {
        return reply.send(
          ok<GetChatImageConfigData>({
            enabled: false,
            free_trial: emptyFreeTrialQuota('basic_image', 0),
            next_billing: {
              billing_mode: 'paid',
              wallet_policy: 'main_only',
              price_credits: 0,
              price_label: '',
              free_trial_limit: 0,
              free_trial_ordinal: null,
              free_trials_remaining: 0,
            },
          })
        );
      }
      const dbUser = await getOrCreateDbUser(request.user);
      const price = await priceOrNull(request, dbUser.id, runtime.config.price_credits);
      if (!price) {
        return reply.status(503).send(VIP_UNAVAILABLE);
      }
      const quota = await freeTrials.quota(dbUser.id, 'basic_image', price.freeTrialLimit);
      return reply.send(
        ok<GetChatImageConfigData>({
          enabled: true,
          free_trial: quota,
          next_billing: {
            billing_mode: quota.free_trials_remaining > 0 ? 'free_trial' : 'paid',
            wallet_policy: 'main_only',
            price_credits: price.quote.payableCredits,
            price_label: price.quote.priceLabel,
            free_trial_limit: quota.free_trial_limit,
            free_trial_ordinal: quota.next_trial_ordinal,
            free_trials_remaining: quota.free_trials_remaining,
          },
          intro: await introOrNull(request, dbUser.id, quota.free_trials_remaining),
        })
      );
    }
  );

  app.post(
    '/api/v1/chat-image/intro-events',
    { preHandler: [requireProductAuth] },
    recordIntroEvent
  );

  /** 进对话时拉一次，有图在画时前端轮询；功能关了也照常返回已经画好的图。 */
  app.get(
    '/api/v1/conversations/:sessionId/reply-images',
    { preHandler: [requireProductAuth] },
    async (request, reply) => {
      if (!(await ownedSession(request, reply))) return reply;
      const { sessionId } = request.params as { sessionId: string };
      const rows = await images.listBySession(sessionId);
      return reply.send(
        ok<GetSessionReplyImagesData>({
          images: rows.length ? await toReplyImageStates(rows, images) : [],
        })
      );
    }
  );

  app.post(
    '/api/v1/conversations/:sessionId/messages/:messageId/reply-images',
    { preHandler: [requireProductAuth] },
    acceptChatImage
  );
  app.get(
    '/api/v1/conversations/:sessionId/messages/:messageId/reply-images',
    { preHandler: [requireProductAuth] },
    listVersions
  );
  app.put(
    '/api/v1/conversations/:sessionId/messages/:messageId/shown-image',
    { preHandler: [requireProductAuth] },
    chooseShown
  );
}
