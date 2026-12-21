/**
 * 增长弹窗（进群 / VIP / 临期续费）的本地虚构数据。只有专用场景会返回弹窗，其它场景一律为空，
 * 避免影响既有界面用例。点「立即进群领取」后，下一次社群入口查询返回已领取，用来演示到账提示。
 */
import { BIO_LINK_GROWTH_PROMPT } from './bio-link.js';
import { isVipRenewalScenario, vipRenewalFixture } from './vip-renewal.js';

export type GrowthPromptScenario =
  | 'growth-community'
  | 'growth-community-trial-ended'
  | 'growth-vip'
  | 'growth-bio-link';

const COMMUNITY_PROMPT = {
  kind: 'community',
  context: 'rounds',
  at_rounds: 13,
  reward_days: 3,
  telegram_url: 'https://t.me/preview_community',
  fallback_handle: '@preview_community',
};
/** 新人体验刚结束：被切到付费那一轮写完后弹（预览里直接到点） */
const COMMUNITY_TRIAL_ENDED_PROMPT = { ...COMMUNITY_PROMPT, context: 'trial_ended' };
const VIP_PROMPT = {
  kind: 'vip',
  at_rounds: 50,
  price_cents: 3888,
  duration_days: 31,
  bonus_credits: 3000,
  checkin_daily_credits: 150,
};

/** 后台回复引导：只在 reply-tour 场景给；等待时间缩短到 1.5 秒，免得用例干等 */
const REPLY_TOUR = { at_rounds: 10, wait_ms: 1500 };

export function createGrowthPromptFixture() {
  let communityAccepted = false;
  let replyTourShown = false;
  const events: Array<{ kind: string; event: string }> = [];
  const replyTourEvents: Array<{ event: string; step?: string }> = [];
  return {
    reset() {
      communityAccepted = false;
      replyTourShown = false;
      events.length = 0;
      replyTourEvents.length = 0;
    },
    events,
    replyTourEvents,
    /** 进群卡点过主按钮后，社群入口改报已领取。 */
    get communityRewarded() {
      return communityAccepted;
    },
    handle(method: string, path: string, body: unknown, scenario: string): unknown | undefined {
      if (path === '/api/growth/prompts' && method === 'GET') {
        if (scenario === 'growth-community')
          return { total_rounds: 13, prompts: [COMMUNITY_PROMPT] };
        if (scenario === 'growth-community-trial-ended')
          return { total_rounds: 13, prompts: [COMMUNITY_TRIAL_ENDED_PROMPT] };
        if (scenario === 'growth-vip') return { total_rounds: 50, prompts: [VIP_PROMPT] };
        if (isVipRenewalScenario(scenario))
          return { total_rounds: 1, prompts: [vipRenewalFixture(scenario).prompt] };
        if (scenario === 'growth-bio-link')
          return { total_rounds: 13, prompts: [BIO_LINK_GROWTH_PROMPT] };
        if (scenario === 'reply-tour')
          return { total_rounds: 12, prompts: [], reply_tour: replyTourShown ? null : REPLY_TOUR };
        return { total_rounds: 0, prompts: [] };
      }
      if (path === '/api/growth/reply-tour/events' && method === 'POST') {
        const record = (body ?? {}) as { event?: string; step?: string };
        replyTourEvents.push({ event: String(record.event), step: record.step });
        if (record.event === 'shown') replyTourShown = true;
        return { recorded: record.event === 'shown' };
      }
      if (path === '/api/growth/prompts/events' && method === 'POST') {
        const record = (body ?? {}) as { kind?: string; event?: string };
        events.push({ kind: String(record.kind), event: String(record.event) });
        if (record.kind === 'community' && record.event === 'accepted') communityAccepted = true;
        return { recorded: true };
      }
      return undefined;
    },
  };
}
