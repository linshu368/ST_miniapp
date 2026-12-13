import type { BioLinkState, BioLinkStatusData } from '@miniapp/shared';

export const BIO_LINK_SCENARIOS = {
  'bio-link-missing': {
    label: '简介挂链接 · 未挂与检测领奖',
    description: '第一页极简 2 行，点开抽屉看完整规则与教程，检测后直接进池 30 并领取',
    path: '/profile',
  },
  'bio-link-full': {
    label: '简介挂链接 · 90 满仓领取',
    description: '星尘池 90/90 已满停涨，点「领取 90」清空入钱包并变为明日 00:00 +30',
    path: '/profile',
  },
  'bio-link-removed': {
    label: '简介挂链接 · 断链待领冻结',
    description: '删掉简介链接后已攒 60 星尘冻结保留，点开抽屉提示挂回可领',
    path: '/profile',
  },
  'growth-bio-link': {
    label: '增长弹窗 · 简介挂链接',
    description: '对话页弹出极简 900 星尘/月礼券，点「一键复制」进入详情抽屉',
    path: '/chats',
  },
} as const;

const SAMPLE_LINK = 't.me/MIJINGAI_bot?startapp=inv_AB12CD34';
const SAMPLE_TEXT = `秘境AI  ——免费高质量的无限制成人AI聊天平台 ${SAMPLE_LINK}`;

export const BIO_LINK_GROWTH_PROMPT = {
  kind: 'bio_link' as const,
  at_rounds: 13,
  monthly_credits: 900,
  daily_credits: 30,
  invite_free_chat_days: 1,
  bio_text: SAMPLE_TEXT,
};

function disabledStatus(): BioLinkStatusData {
  return {
    enabled: false,
    state: 'unknown',
    bio_text: '',
    link: '',
    bot_username: '',
    daily_credits: 0,
    cap_days: 0,
    cap_credits: 0,
    monthly_credits: 0,
    pending_credits: 0,
    claimed_today: false,
    invite_free_chat_days: 0,
    claimed_credits: 0,
    granted_credits: 0,
    invite: { invited_count: 0, free_chat_days: 0 },
    new_invite_rewards: { count: 0, free_chat_days: 0 },
    tutorial: { ios: [], android: [] },
  };
}

export function createBioLinkFixture() {
  let active = false;
  let state: BioLinkState = 'missing';
  let pendingCredits = 0;
  let claimedToday = false;
  let invitedCount = 0;
  let freeChatDays = 0;

  const snapshot = (claimedCredits = 0): BioLinkStatusData => {
    if (!active) return disabledStatus();
    return {
      enabled: true,
      state,
      bio_text: SAMPLE_TEXT,
      link: SAMPLE_LINK,
      bot_username: 'MIJINGAI_bot',
      daily_credits: 30,
      cap_days: 3,
      cap_credits: 90,
      monthly_credits: 900,
      pending_credits: pendingCredits,
      claimed_today: claimedToday,
      invite_free_chat_days: 1,
      claimed_credits: claimedCredits,
      granted_credits: claimedCredits,
      invite: { invited_count: invitedCount, free_chat_days: freeChatDays },
      new_invite_rewards: { count: 0, free_chat_days: 0 },
      tutorial: { ios: [], android: [] },
    };
  };

  return {
    reset(scenario: string) {
      active =
        scenario === 'bio-link-missing' ||
        scenario === 'bio-link-full' ||
        scenario === 'bio-link-removed' ||
        scenario === 'growth-bio-link';
      if (scenario === 'bio-link-full') {
        state = 'linked';
        pendingCredits = 90;
        claimedToday = false;
        invitedCount = 2;
        freeChatDays = 5;
      } else if (scenario === 'bio-link-removed') {
        state = 'removed';
        pendingCredits = 60;
        claimedToday = false;
        invitedCount = 1;
        freeChatDays = 1;
      } else {
        state = 'missing';
        pendingCredits = 0;
        claimedToday = false;
        invitedCount = 0;
        freeChatDays = 0;
      }
    },
    check(body: unknown): BioLinkStatusData {
      const forced = Boolean((body as { force?: unknown } | null)?.force === true);
      if (active && forced && state !== 'linked') {
        state = 'linked';
        if (!claimedToday) pendingCredits = Math.min(90, pendingCredits + 30);
      }
      return snapshot(0);
    },
    claim(addWalletCredits: (amount: number) => void): BioLinkStatusData {
      if (!active || state !== 'linked' || pendingCredits <= 0) {
        return snapshot(0);
      }
      const claimed = pendingCredits;
      pendingCredits = 0;
      claimedToday = true;
      addWalletCredits(claimed);
      return snapshot(claimed);
    },
  };
}
