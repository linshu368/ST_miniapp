/**
 * 某用户「此刻起免费畅聊能连续开放到哪」（毫秒时间戳；此刻没开放为 null）。
 *
 * 运营延长与拉新送畅聊都用它当顺延起点：新人体验、进群畅聊、开通礼、畅聊日、福利期、之前的延长都算上，
 * 新的一段接在后面而不是和已有的重叠。读任何一项事实失败都抛出，由调用方决定整体失败还是降级。
 */
import { findUserCreatedAt } from '../../lib/user.js';
import { MiniappVipRepository } from '../../infrastructure/repositories/MiniappVipRepository.js';
import { readCommunityFreeChat } from '../community/facts.js';
import { freeZoneCoveredUntil } from './access.js';
import { fetchFreeZoneConfig } from './config.js';
import { readManualFreeChat } from './manual-grants.js';
import { resolveTrialHoursOverride } from './trial-hours-experiment.js';

let vipRepository: MiniappVipRepository | null = null;
const vip = () => (vipRepository ??= new MiniappVipRepository());

export async function readFreeChatCoveredUntil(
  user: { id: string; createdAt?: string | null },
  now: Date
): Promise<number | null> {
  const [config, vipValidUntil, lastVipGrant, communityFreeChat, manualFreeChat, createdAt] =
    await Promise.all([
      fetchFreeZoneConfig(),
      vip().readValidUntil(user.id),
      vip().readLatestGrant(user.id),
      readCommunityFreeChat(user.id),
      readManualFreeChat(user.id, now.getTime()),
      user.createdAt ? Promise.resolve(user.createdAt) : findUserCreatedAt(user.id),
    ]);
  const trialHoursOverride = await resolveTrialHoursOverride(user.id, createdAt, {
    nowMs: now.getTime(),
  });
  return freeZoneCoveredUntil({
    config,
    now,
    facts: {
      createdAt,
      vipValidUntil,
      lastVipGrantAt: lastVipGrant?.grantedAt ?? null,
      lastVipGrantRenewal: lastVipGrant?.renewal ?? null,
      communityFreeChat,
      manualFreeChat,
      trialHoursOverride,
    },
  });
}
