import { useMemo, useState } from 'react';
import type { PaymentChannelsConfig, PaymentType } from '@miniapp/shared';

import {
  collapsedPaymentTypes,
  orderedPaymentTypes,
  resolveEffectivePaymentType,
} from '@/lib/utils/payment';

/** 解析 `?payment_type=`；订单页"换个支付方式"跳回商品页时带上，其他值一律忽略。 */
export function parsePreferredPaymentType(value: string | null | undefined): PaymentType | null {
  return value === 'alipay' || value === 'wxpay' ? value : null;
}

/**
 * 充值页与 VIP 页共用的支付方式选择状态。展开不持久化，每次进页面重新收起；
 * 带了偏好渠道时直接展开，否则折叠视图可能把被选中的渠道藏起来。
 * 未手动切换前完全派生自运营配置的 default_payment_type，避免首帧占位值盖过微信优先配置。
 */
export function useCheckoutPaymentType(
  channels: PaymentChannelsConfig | undefined,
  preferred: PaymentType | null = null
) {
  const [selectedType, setSelectedType] = useState<PaymentType | null>(preferred);
  const [showAll, setShowAll] = useState(preferred !== null);
  const defaultPaymentType = channels?.default_payment_type ?? 'alipay';
  const paymentTypes = useMemo<PaymentType[]>(() => orderedPaymentTypes(channels), [channels]);

  const paymentType = resolveEffectivePaymentType({
    selectedType,
    paymentTypes,
    defaultPaymentType,
    loaded: Boolean(channels),
  });

  const visiblePaymentTypes = showAll
    ? paymentTypes
    : collapsedPaymentTypes(paymentTypes, defaultPaymentType);
  const recommendedPaymentType =
    channels && paymentTypes.includes(defaultPaymentType) ? defaultPaymentType : null;

  return {
    paymentType,
    setPaymentType: (type: PaymentType) => setSelectedType(type),
    paymentTypes,
    visiblePaymentTypes,
    hasMorePaymentTypes: visiblePaymentTypes.length < paymentTypes.length,
    showAllPaymentTypes: () => setShowAll(true),
    recommendedPaymentType,
    channelsLoaded: Boolean(channels),
  };
}
