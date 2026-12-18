import { Prisma } from '@prisma/client';
import { queryRestShapedRows } from '../../lib/db.js';
import { fetchRuntimeConfigEntries } from '../../platform/runtime-config.js';
import {
  CHECKIN_NEW_USER_CREDITS_CONFIG_KEY,
  CHECKIN_VETERAN_CREDITS_CONFIG_KEY,
  DEFAULT_CHECKIN_NEW_USER_CREDITS,
  DEFAULT_CHECKIN_VETERAN_CREDITS,
  DEFAULT_VIP_CHECKIN_BONUS_CONFIG,
  getNextDailyCheckinAt,
  parseCheckinTierCredits,
  type VipCheckinBonusConfig,
} from '@miniapp/shared';
import { quoteDailyCheckinReward } from '../../features/vip/checkin-reward.js';
import type { DailyCheckinStatus } from './wallet-model.js';

const CHECKIN_READ_TIMEOUT_MS = 5_000;

export async function getDailyCheckinStatus(
  userId: string,
  input: {
    createdAt: string;
    vipCredits?: VipCheckinBonusConfig;
  }
): Promise<DailyCheckinStatus> {
  // 签到额度走统一 runtime-config 缓存，VIP 到期与最近签到合并为单次直连 Postgres 查询。
  const [configEntries, rows] = await Promise.all([
    fetchRuntimeConfigEntries([
      CHECKIN_NEW_USER_CREDITS_CONFIG_KEY,
      CHECKIN_VETERAN_CREDITS_CONFIG_KEY,
    ]).catch((error: unknown) => {
      throw new Error(`查询签到配置失败：${(error as Error).message}`, { cause: error });
    }),
    queryRestShapedRows<{ valid_until: string | null; last_claimed_at: string | null }>(
      Prisma.sql`
        select
          (select valid_until from billing.vip_memberships where user_id = ${userId}::uuid limit 1) as valid_until,
          (select claimed_at from features.daily_checkins where user_id = ${userId}::uuid order by claimed_at desc limit 1) as last_claimed_at
      `,
      AbortSignal.timeout(CHECKIN_READ_TIMEOUT_MS)
    ).catch((error: unknown) => {
      throw new Error(`查询签到状态失败：${(error as Error).message}`, { cause: error });
    }),
  ]);

  const newUserRow = configEntries.get(CHECKIN_NEW_USER_CREDITS_CONFIG_KEY);
  const veteranRow = configEntries.get(CHECKIN_VETERAN_CREDITS_CONFIG_KEY);
  const newUserCredits = parseCheckinTierCredits(
    newUserRow?.value ?? newUserRow?.textValue,
    DEFAULT_CHECKIN_NEW_USER_CREDITS
  );
  const veteranCredits = parseCheckinTierCredits(
    veteranRow?.value ?? veteranRow?.textValue,
    DEFAULT_CHECKIN_VETERAN_CREDITS
  );

  const now = new Date();
  const row = rows[0];
  const validUntil = typeof row?.valid_until === 'string' ? row.valid_until : null;
  const quote = quoteDailyCheckinReward({
    createdAt: input.createdAt,
    validUntil,
    now: now.toISOString(),
    vipCredits: input.vipCredits ?? DEFAULT_VIP_CHECKIN_BONUS_CONFIG,
    newUserCredits,
    veteranCredits,
  });

  const lastClaimedAt = typeof row?.last_claimed_at === 'string' ? row.last_claimed_at : null;
  const nextClaimAt = lastClaimedAt ? getNextDailyCheckinAt(lastClaimedAt) : null;

  return {
    can_claim: !nextClaimAt || now.getTime() >= new Date(nextClaimAt).getTime(),
    last_claimed_at: lastClaimedAt,
    next_claim_at: nextClaimAt,
    reward_credits: quote.reward_credits,
    base_reward_credits: quote.base_reward_credits,
    vip_reward_credits: quote.vip_reward_credits,
    main_reward_credits: quote.main_reward_credits,
    bonus_reward_credits: quote.bonus_reward_credits,
  };
}
