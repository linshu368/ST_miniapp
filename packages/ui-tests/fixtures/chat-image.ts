import {
  CHAT_IMAGE_INTRO_MAX_REPLIES,
  ChooseReplyImageRequestSchema,
  CreateReplyImageRequestSchema,
  RecordChatImageIntroRequestSchema,
  type ChatReplyImage,
  type GetChatImageConfigData,
  type GetReplyImageVersionsData,
  type GetSessionReplyImagesData,
  type ReplyImageState,
} from '@miniapp/shared';

/** 对话页画图的本地预览：不调模型，图固定用虚构的风景占位图。 */
export const CHAT_IMAGE_SCENARIOS = {
  'chat-image': {
    label: '对话页画图',
    description: '20 轮对话；点图标 3 秒后图加在回复下面，可看大图、一句话重画、翻回任意一张接着改',
  },
  'chat-image-retry': {
    label: '画图失败再试',
    description: '第一次没画出来、不扣星尘，再点一次成功',
  },
  'chat-image-refused': {
    label: '这条不能画',
    description: '判为不能画：显示一句说明，图标收起',
  },
  'chat-image-low': {
    label: '画图余额不足',
    description: '免费次数用完、星尘不够，点图标跳充值页',
  },
  'chat-image-intro': {
    label: '画图入口引导',
    description: '再写完一条回复：递一张卡、按钮带字；关掉或画过就变回小图标',
  },
  'chat-image-intro-last': {
    label: '画图引导退场',
    description: '已经看过 29 条：下一条还带字，再下一条变回小图标',
  },
} as const;

export type ChatImageScenario = keyof typeof CHAT_IMAGE_SCENARIOS;
export const isChatImageScenario = (value: string): value is ChatImageScenario =>
  Object.hasOwn(CHAT_IMAGE_SCENARIOS, value);

export class ChatImageFailure {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly message: string
  ) {}
}

const DRAW_MS = 3_000;
const FREE_LIMIT = 1;

export function createChatImageFixture(imageUrl: string) {
  let scenario = '';
  let drawn = 0;
  let used = 0;
  /** 引导期间写完的回复数；null = 不引导 */
  let introSeen: number | null = null;
  /** 每条回复画过的图，先画的在前；shown 是回复下面显示的那张 */
  const replies = new Map<
    string,
    { images: ChatReplyImage[]; shown: string; error: string | null }
  >();
  const jobs = new Map<string, { readyAt: number; outcome: 'ready' | string }>();
  const replyOf = (messageId: string) => {
    const reply = replies.get(messageId) ?? { images: [], shown: '', error: null };
    replies.set(messageId, reply);
    return reply;
  };

  const settle = () => {
    for (const [messageId, job] of jobs) {
      if (Date.now() < job.readyAt) continue;
      jobs.delete(messageId);
      const reply = replyOf(messageId);
      reply.error = job.outcome === 'ready' ? null : job.outcome;
      if (job.outcome !== 'ready') continue;
      used += 1;
      const free = used <= FREE_LIMIT;
      reply.shown = `53000000-0000-4000-8000-${String(used).padStart(12, '0')}`;
      reply.images.push({
        id: reply.shown,
        url: `${imageUrl}?drawn=${used}`,
        width: 960,
        height: 1280,
        billing_mode: free ? 'free_trial' : 'paid',
        free_trial_ordinal: free ? used : null,
        price_label: free ? '' : '40 星尘',
      });
    }
  };
  const states = (): ReplyImageState[] =>
    [...replies].map(([messageId, reply]) => ({
      message_id: messageId,
      image: reply.images.find((image) => image.id === reply.shown) ?? null,
      drawn_count: reply.images.length,
      pending: jobs.has(messageId),
      error_code: jobs.has(messageId) ? null : reply.error,
    }));

  const config = (): GetChatImageConfigData => {
    const remaining = scenario === 'chat-image-low' ? 0 : Math.max(0, FREE_LIMIT - used);
    const ordinal = remaining > 0 ? used + 1 : null;
    return {
      enabled: isChatImageScenario(scenario),
      free_trial: {
        feature: 'basic_image',
        free_trial_limit: FREE_LIMIT,
        free_trials_used: FREE_LIMIT - remaining,
        free_trials_reserved: 0,
        free_trials_remaining: remaining,
        next_trial_ordinal: ordinal,
      },
      next_billing: {
        billing_mode: remaining > 0 ? 'free_trial' : 'paid',
        wallet_policy: 'main_only',
        price_credits: 40,
        price_label: '40 星尘',
        free_trial_limit: FREE_LIMIT,
        free_trial_ordinal: ordinal,
        free_trials_remaining: remaining,
      },
      intro:
        introSeen === null || remaining === 0 || introSeen >= CHAT_IMAGE_INTRO_MAX_REPLIES
          ? null
          : { seen_replies: introSeen },
    };
  };

  return {
    reset(next: string) {
      scenario = next;
      drawn = 0;
      used = 0;
      introSeen =
        next === 'chat-image-intro'
          ? 0
          : next === 'chat-image-intro-last'
            ? CHAT_IMAGE_INTRO_MAX_REPLIES - 1
            : null;
      replies.clear();
      jobs.clear();
    },
    handle(method: string, path: string, body: unknown) {
      if (path === '/api/v1/chat-image/config' && method === 'GET') return config();
      if (path === '/api/v1/chat-image/intro-events' && method === 'POST') {
        const input = RecordChatImageIntroRequestSchema.safeParse(body);
        if (!input.success) return new ChatImageFailure(400, 'BAD_REQUEST', '参数不正确');
        if (input.data.event === 'dismissed') introSeen = null;
        else if (introSeen !== null) introSeen += 1;
        return { recorded: true };
      }
      if (/^\/api\/v1\/conversations\/[^/]+\/reply-images$/.test(path) && method === 'GET') {
        settle();
        return { images: states() } satisfies GetSessionReplyImagesData;
      }
      const match = path.match(
        /^\/api\/v1\/conversations\/[^/]+\/messages\/([^/]+)\/(reply-images|shown-image)$/
      );
      if (!match) return undefined;
      const messageId = match[1]!;
      const reply = replyOf(messageId);
      const drawnHere = (id: string | undefined) => reply.images.some((image) => image.id === id);
      if (match[2] === 'shown-image') {
        const chosen = ChooseReplyImageRequestSchema.safeParse(body);
        if (method !== 'PUT' || !chosen.success || !drawnHere(chosen.data.image_id))
          return new ChatImageFailure(404, 'NOT_FOUND', '那张图已经不在了');
        reply.shown = chosen.data.image_id;
        return chosen.data;
      }
      if (method === 'GET') return { images: reply.images } satisfies GetReplyImageVersionsData;
      if (method !== 'POST') return undefined;
      const request = CreateReplyImageRequestSchema.safeParse(body ?? {});
      if (!request.success)
        return new ChatImageFailure(400, 'BAD_REQUEST', '画面要求太长，一句话就好');
      if (request.data.base_image_id && !drawnHere(request.data.base_image_id))
        return new ChatImageFailure(400, 'BAD_REQUEST', '那张图已经不在了');
      if (scenario === 'chat-image-low')
        return new ChatImageFailure(402, 'insufficient_balance', '星尘余额不足');
      if (jobs.has(messageId)) return new ChatImageFailure(409, 'CONFLICT', '这条回复正在画');
      drawn += 1;
      const outcome =
        scenario === 'chat-image-refused'
          ? 'chat_image_refused'
          : scenario === 'chat-image-retry' && drawn === 1
            ? 'chat_image_not_drawn'
            : 'ready';
      jobs.set(messageId, { readyAt: Date.now() + DRAW_MS, outcome });
      return { image_id: `image-job-${drawn}`, message_id: messageId };
    },
  };
}
