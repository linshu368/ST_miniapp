import type { BioLinkConfig } from '@miniapp/shared';
import type { InviteRewardRulesConfig, InviteCenterConfig } from './configSchemas';
/** 2026-12-10 起的拉新送畅聊规则（新人聊满 3 轮送 1 天、首次付费送 3 天）。 */
export const DEFAULT_INVITE_REWARD_RULES: InviteRewardRulesConfig = {
  rules: [
    { rule_key: 'invitee_chat_rounds', enabled: true, threshold_rounds: 3, free_chat_days: 1 },
    { rule_key: 'invitee_first_paid', enabled: true, free_chat_days: 3 },
  ],
};

/** 简介挂链接的推荐初值；生产迁移不写值，运营发布后才开放。 */
export const DEFAULT_BIO_LINK_CONFIG: BioLinkConfig = {
  enabled: false,
  daily_credits: 30,
  cap_days: 3,
  monthly_credits: 900,
  intro_text: '秘境AI  ——免费高质量的无限制成人AI聊天平台',
  prompt: { enabled: true, min_account_age_days: 7, max_shows: 2, min_interval_hours: 24 },
  tutorial: { ios: [], android: [] },
};

export const DEFAULT_INVITE_CENTER_CONFIG: InviteCenterConfig = {
  poster_url: '',
  copy_templates: [
    '我在这里发现了超多有趣的角色，快来和我一起聊！点击专属链接注册，我们都能拿星尘奖励：{link}',
  ],
};

/**
 * Safe Admin fallback only. The authoritative published template remains the
 * managed runtime value; this fallback keeps a new/empty environment from
 * offering the retired INTERACTION_MODE contract.
 */
export const DEFAULT_SYSTEM_INSTRUCTIONS = [
  '# Roleplay System Instructions',
  '',
  '只输出最终展示内容；不得替用户决定行动。剧情正文始终先输出；选项开启时在正文之后追加选项，关闭时完整省略选项标签、标题和占位内容。',
  '',
  '## 选项',
  '{{CHOICE_RULES}}',
  '',
  '## 用户个人偏好',
  '{{USER_CUSTOM_INSTRUCTIONS}}',
  '',
  '剧情正文篇幅为 {{WORD_COUNT}} 字，仅使用简体中文。',
].join('\n');
