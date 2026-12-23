import {
  CreateReplyImageRequestSchema,
  type GetChatImageConfigData,
  type GetSessionReplyImagesData,
  type ReplyImageState,
} from '@miniapp/shared';

/** 对话页画图的本地预览：不调模型，图固定用虚构的风景占位图。 */
export const CHAT_IMAGE_SCENARIOS = {
  'chat-image': {
    label: '对话页画图',
    description: '20 轮对话；点图标 3 秒后图加在回复下面，可看大图、一句话重画',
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
  const states = new Map<string, ReplyImageState>();
  const jobs = new Map<string, { readyAt: number; outcome: 'ready' | string }>();

  const settle = () => {
    for (const [messageId, job] of jobs) {
      if (Date.now() < job.readyAt) continue;
      jobs.delete(messageId);
      const previous = states.get(messageId)?.image ?? null;
      if (job.outcome !== 'ready') {
        states.set(messageId, {
          message_id: messageId,
          image: previous,
          pending: false,
          error_code: job.outcome,
        });
        continue;
      }
      used += 1;
      const free = used <= FREE_LIMIT;
      states.set(messageId, {
        message_id: messageId,
        image: {
          id: `image-${used}`,
          url: `${imageUrl}?drawn=${used}`,
          width: 960,
          height: 1280,
          billing_mode: free ? 'free_trial' : 'paid',
          free_trial_ordinal: free ? used : null,
          price_label: free ? '' : '40 星尘',
        },
        pending: false,
        error_code: null,
      });
    }
  };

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
    };
  };

  return {
    reset(next: string) {
      scenario = next;
      drawn = 0;
      used = 0;
      states.clear();
      jobs.clear();
    },
    handle(method: string, path: string, body: unknown) {
      if (path === '/api/v1/chat-image/config' && method === 'GET') return config();
      if (/^\/api\/v1\/conversations\/[^/]+\/reply-images$/.test(path) && method === 'GET') {
        settle();
        return { images: [...states.values()] } satisfies GetSessionReplyImagesData;
      }
      const match = path.match(
        /^\/api\/v1\/conversations\/[^/]+\/messages\/([^/]+)\/reply-images$/
      );
      if (!match || method !== 'POST') return undefined;
      const messageId = match[1]!;
      if (!CreateReplyImageRequestSchema.safeParse(body ?? {}).success)
        return new ChatImageFailure(400, 'BAD_REQUEST', '画面要求太长，一句话就好');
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
      states.set(messageId, {
        message_id: messageId,
        image: states.get(messageId)?.image ?? null,
        pending: true,
        error_code: null,
      });
      return { image_id: `image-job-${drawn}`, message_id: messageId };
    },
  };
}
