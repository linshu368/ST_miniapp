/**
 * 小说付费墙：收藏量达到门槛的书，非会员只能试读开头，之后开 VIP 或用星尘单本永久解锁。
 *
 * - 判定用目录快照里的喜欢数（来源星标 + 本站喜欢），免费书不查会员、不查解锁记录。
 * - 会员状态用严格读取：读失败抛错（路由 503），不能把付过钱的会员当成非会员锁住。
 * - 解锁记录 = billing.usage_charges 里的 charged 行（见 NovelUnlockRepository）。
 */
import type { NovelAccess, NovelPaywall, NovelPaywallConfig } from '@miniapp/shared';
import { randomUUID } from 'node:crypto';
import { NovelUnlockRepository } from '../../infrastructure/repositories/NovelUnlockRepository.js';
import { VipStatusService } from '../vip/vip-status.js';
import { type CatalogSnapshot, likeCount } from './catalog.js';

// 懒创建：Supabase 客户端在没配环境变量的进程（单测、离线脚本）里构造会抛错，免费书路径用不到它们
let vipService: VipStatusService | null = null;
let unlockRepo: NovelUnlockRepository | null = null;
const vip = () => (vipService ??= new VipStatusService());
const unlocks = () => (unlockRepo ??= new NovelUnlockRepository());

export class NovelLockedError extends Error {}
export class NovelPriceChangedError extends Error {
  constructor(readonly credits: number) {
    super(`novel unlock price changed to ${credits}`);
  }
}
export class NovelCreditsInsufficientError extends Error {}

/** 这本书收不收费：开关关或喜欢数不到门槛 → null */
export function paywallConfigFor(
  snapshot: CatalogSnapshot,
  index: number
): NovelPaywallConfig | null {
  const config = snapshot.paywall;
  if (!config.enabled || likeCount(snapshot, index) < config.min_likes) return null;
  return config;
}

/** userId 为 null 是 Web 游客：没有会员和解锁，按试读给（不查库）。 */
export async function resolvePaywall(
  userId: string | null,
  novelId: string,
  config: NovelPaywallConfig
): Promise<NovelPaywall> {
  if (!userId)
    return {
      access: 'trial',
      trial_chars: config.trial_chars,
      unlock_credits: config.unlock_credits,
      vip_expired: false,
    };
  const [status, unlocked] = await Promise.all([
    vip().getStatusStrict(userId),
    unlocks().isUnlocked(userId, novelId),
  ]);
  const access: NovelAccess = status.active ? 'vip' : unlocked ? 'unlocked' : 'trial';
  return {
    access,
    trial_chars: config.trial_chars,
    unlock_credits: config.unlock_credits,
    vip_expired: !status.active && status.valid_until !== null,
  };
}

export interface UnlockResult {
  outcome: 'charged' | 'already_unlocked' | 'vip';
  chargedCredits: number;
  mainCredits: number;
  bonusCredits: number;
}

/**
 * 星尘解锁。credits 是用户确认过的价格：和当前价不同就拒绝（不按用户没看过的价格扣）。
 * 会员不扣；买过的不重复扣（数据库再兜一层：咨询锁 + 已解锁检查）。
 */
export async function chargeUnlock(
  userId: string,
  novelId: string,
  config: NovelPaywallConfig,
  credits: number
): Promise<UnlockResult> {
  if (credits !== config.unlock_credits) throw new NovelPriceChangedError(config.unlock_credits);
  const paywall = await resolvePaywall(userId, novelId, config);
  const none = { chargedCredits: 0, mainCredits: 0, bonusCredits: 0 };
  if (paywall.access === 'vip') return { outcome: 'vip', ...none };
  if (paywall.access === 'unlocked') return { outcome: 'already_unlocked', ...none };
  const result = await unlocks().charge({
    chargeId: randomUUID(),
    userId,
    novelId,
    amount: config.unlock_credits,
  });
  if (result.status === 'insufficient') throw new NovelCreditsInsufficientError(novelId);
  if (result.status === 'already_charged') return { outcome: 'already_unlocked', ...none };
  return {
    outcome: 'charged',
    chargedCredits: config.unlock_credits,
    mainCredits: result.mainCredits,
    bonusCredits: result.bonusCredits,
  };
}
