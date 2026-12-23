import type { MediaBillingMode, MediaBillingPreview } from '@miniapp/shared';

/**
 * 免费次数文案只展示接口里的已发布上限。
 * 上限缺失时不补一个写死的次数，避免把默认 3 当成当前配置。
 */
export function formatFreeTrialBillingLabel(
  ordinal: number | null | undefined,
  limit: number | null | undefined
): string {
  const noCharge = '本次不消耗星尘';
  if (typeof limit !== 'number' || !Number.isInteger(limit)) return `免费体验 · ${noCharge}`;
  const shownOrdinal = typeof ordinal === 'number' && Number.isInteger(ordinal) ? ordinal : 1;
  return `免费体验 第 ${shownOrdinal}/${limit} 次 · ${noCharge}`;
}

/** 报价刷新或失败时不沿用缓存里的免费承诺；次数只来自服务端。 */
export function formatMediaBillingPreview(
  billing: MediaBillingPreview | undefined,
  refreshing: boolean,
  failed: boolean,
  allowFreeTrial = true
): string {
  if (refreshing) return '正在更新费用…';
  if (failed || !billing) return '费用没查到，稍后再试';
  if (allowFreeTrial && billing.billing_mode === 'free_trial') {
    return formatFreeTrialBillingLabel(billing.free_trial_ordinal, billing.free_trial_limit);
  }
  return billing.billing_mode === 'paid'
    ? `${billing.price_label} · 从充值星尘扣除`
    : billing.price_label;
}

/** 已受理 attempt 的固化计费文案；不能用 next_billing 反推本次结果。 */
export function formatMediaAttemptBillingLabel(
  attempt: {
    billing_mode: MediaBillingMode;
    free_trial_ordinal: number | null;
    price_label: string;
  },
  freeTrialLimit: number | null | undefined,
  allowFreeTrial = true
): string {
  if (allowFreeTrial && attempt.billing_mode === 'free_trial') {
    return formatFreeTrialBillingLabel(attempt.free_trial_ordinal, freeTrialLimit);
  }
  return attempt.billing_mode === 'paid'
    ? `${attempt.price_label} · 从充值星尘扣除`
    : attempt.price_label;
}

/**
 * 画图只在点之前标价，画完不再提扣了多少（用户定：避免损失感）。
 * 这句放在「重画」旁边，说的是下一张。每画一张都会重查一次，期间沿用原来的价格，
 * 不闪「正在更新费用」；免费次数可能刚用掉，没查清之前先空着，不沿用。
 */
export function formatImagePriceTag(
  billing: MediaBillingPreview | undefined,
  refreshing: boolean,
  failed: boolean
): string {
  if (refreshing && billing?.billing_mode !== 'paid') return '';
  if (failed || !billing) return formatMediaBillingPreview(billing, false, failed);
  return billing.billing_mode === 'free_trial' ? '这次免费' : `${billing.price_credits} 星尘一张`;
}

/**
 * 图下面的小字：只有免费的那张有，付费的什么都不写。
 * 点图标是直接开画的，免费用完后的价格要在这里先说清楚。
 */
export function formatDrawnImageNote(
  image: { billing_mode: MediaBillingMode },
  next: MediaBillingPreview | undefined
): string | null {
  if (image.billing_mode !== 'free_trial') return null;
  return next?.billing_mode === 'paid'
    ? `这张免费，之后每张 ${next.price_credits} 星尘`
    : '这张免费';
}
