/**
 * VIP 临期续费弹窗（增长弹窗 kind = vip_renewal）：只在窗口里的会员畅聊日和最后 48 小时弹，
 * 每个北京日期最多一次。展示上限借用 record_growth_prompt_event 的「次数 + 间隔」：
 * 次数上限 = 已展示 + 1（多设备同时弹只有一个成功），间隔 = 今天北京零点到现在的秒数
 * （数据库条件 last_at <= now - 间隔 即「今天还没展示过」）。
 */
import type { VipRenewalGrowthPrompt, VipRenewalOffer } from '@miniapp/shared';

import type { PromptCap, PromptState } from '../growth/prompt-rules.js';
import type { SettlementLogger } from '../payment/usecases/PaymentSettlement.js';
import { readVipRenewalOffer } from './renewal-read.js';

const BEIJING_OFFSET_MS = 8 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

export function shanghaiDayStartMs(nowMs: number): number {
  return Math.floor((nowMs + BEIJING_OFFSET_MS) / DAY_MS) * DAY_MS - BEIJING_OFFSET_MS;
}

export function vipRenewalPromptCap(state: PromptState | undefined, nowMs: number): PromptCap {
  return {
    maxShows: (state?.shown_count ?? 0) + 1,
    minIntervalSeconds: Math.max(0, Math.floor((nowMs - shanghaiDayStartMs(nowMs)) / 1000)),
  };
}

export function shouldShowVipRenewalPrompt(
  offer: VipRenewalOffer | null,
  state: PromptState | undefined,
  nowMs: number
): boolean {
  if (!offer || offer.phase === 'open') return false;
  const last = state?.last_shown_at ? Date.parse(state.last_shown_at) : Number.NaN;
  return !Number.isFinite(last) || last < shanghaiDayStartMs(nowMs);
}

export async function buildVipRenewalPrompt(input: {
  userId: string;
  vipValidUntil: string | null;
  state: PromptState | undefined;
  nowMs: number;
  log?: SettlementLogger;
}): Promise<{ prompt: VipRenewalGrowthPrompt | null; phase: VipRenewalOffer['phase'] | null }> {
  const offer = await readVipRenewalOffer({
    userId: input.userId,
    validUntil: input.vipValidUntil,
    nowMs: input.nowMs,
    log: input.log,
  });
  if (!offer || !shouldShowVipRenewalPrompt(offer, input.state, input.nowMs)) {
    return { prompt: null, phase: offer?.phase ?? null };
  }
  return { prompt: { kind: 'vip_renewal', at_rounds: 0, offer }, phase: offer.phase };
}
