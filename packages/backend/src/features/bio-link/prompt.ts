/**
 * 聊天里的「简介挂链接」增长弹窗（kind = bio_link）。
 *
 * 只弹 Telegram 身份、注册满 N 天的老用户（不沉浸的新人没兴趣）；本次打开再聊完 1 轮后弹；
 * 最多 N 次、两次至少隔 N 小时；已登记为挂链状态（含满仓未领）或北京昨天/今天产出过的不弹。读失败按不弹处理。
 */
import type { BioLinkConfig, BioLinkGrowthPrompt } from '@miniapp/shared';
import type { MiniappDbUser } from '../../lib/user.js';
import { resolveTelegramBotUsername } from '../../lib/telegram-links.js';
import { canShowAgain, type PromptCap, type PromptState } from '../growth/prompt-rules.js';
import { readBioLinkConfig, readInviteFreeChatDays } from './config.js';
import { buildBioLink } from './match.js';
import { ensureOwnInviteCode, readBioLinkState, readLatestRewardDate } from './repository.js';
import { beijingDate } from './service.js';

const DAY_MS = 86_400_000;

export function bioLinkPromptCap(config: BioLinkConfig | null): PromptCap {
  if (!config?.prompt.enabled) return { maxShows: 0, minIntervalSeconds: 0 };
  return {
    maxShows: config.prompt.max_shows,
    minIntervalSeconds: config.prompt.min_interval_hours * 3_600,
  };
}

/** 展示事件按此刻配置算上限；功能或弹窗关了上限为 0，展示不会记上。 */
export async function readBioLinkPromptCap(): Promise<PromptCap> {
  return bioLinkPromptCap(await readBioLinkConfig());
}

export async function buildBioLinkPrompt(input: {
  user: MiniappDbUser;
  telegramUserId: string | null;
  state: PromptState | undefined;
  nowMs: number;
}): Promise<BioLinkGrowthPrompt | null> {
  if (!input.telegramUserId) return null;
  const config = await readBioLinkConfig();
  if (!config?.prompt.enabled) return null;
  const createdMs = Date.parse(input.user.created_at);
  if (!Number.isFinite(createdMs)) return null;
  if (input.nowMs - createdMs < config.prompt.min_account_age_days * DAY_MS) return null;
  if (!canShowAgain(input.state, bioLinkPromptCap(config), input.nowMs)) return null;

  const [savedState, latest] = await Promise.all([
    readBioLinkState(input.user.id),
    readLatestRewardDate(input.user.id),
  ]);
  if (savedState?.status === 'linked') return null;
  if (latest !== null && latest >= beijingDate(input.nowMs - DAY_MS)) return null;

  const [botUsername, code, inviteDays] = await Promise.all([
    resolveTelegramBotUsername(),
    ensureOwnInviteCode(input.user.id),
    readInviteFreeChatDays(),
  ]);
  if (!botUsername) return null;
  return {
    kind: 'bio_link',
    at_rounds: (Number(input.user.total_round) || 0) + 1,
    monthly_credits: config.monthly_credits,
    daily_credits: config.daily_credits,
    invite_free_chat_days: inviteDays,
    bio_text: `${config.intro_text} ${buildBioLink(botUsername, code)}`,
  };
}
