import { useEffect, useMemo, useState } from 'react';
import type { PaymentChannelsConfig, PaymentType } from '@miniapp/shared';

import { collapsedPaymentTypes } from '@/lib/utils/payment';

/** 解析 `?payment_type=`；订单页"换个支付方式"跳回商品页时带上，其他值一律忽略。 */
export function parsePreferredPaymentType(value: string | null | undefined): PaymentType | null {
  return value === 'alipay' || value === 'wxpay' ? value : null;
}

/**
 * 充值页与 VIP 页共用的支付方式选择状态。展开不持久化，每次进页面重新收起；
 * 带了偏好渠道时直接展开，否则折叠视图可能把被选中的微信藏起来。
 */
export function useCheckoutPaymentType(
  channels: PaymentChannelsConfig | undefined,
  preferred: PaymentType | null = null
) {
  const [paymentType, setPaymentType] = useState<PaymentType>(preferred ?? 'alipay');
  const [showAll, setShowAll] = useState(preferred !== null);
  const paymentTypes = useMemo<PaymentType[]>(() => {
    if (!channels) return ['alipay'];
    return (['alipay', 'wxpay'] as const).filter((type) =>
      type === 'alipay' ? channels.alipay_enabled : channels.wxpay_enabled
    );
  }, [channels]);
  const defaultPaymentType = channels?.default_payment_type ?? 'alipay';

  useEffect(() => {
    // 渠道配置到达前列表只有占位的支付宝，不能据此把偏好的微信改掉。
    if (!channels) return;
    if (!paymentTypes.includes(paymentType)) setPaymentType(defaultPaymentType);
  }, [channels, defaultPaymentType, paymentType, paymentTypes]);

  const visiblePaymentTypes = showAll
    ? paymentTypes
    : collapsedPaymentTypes(paymentTypes, defaultPaymentType);

  return {
    paymentType,
    setPaymentType,
    paymentTypes,
    visiblePaymentTypes,
    hasMorePaymentTypes: visiblePaymentTypes.length < paymentTypes.length,
    showAllPaymentTypes: () => setShowAll(true),
    recommendAlipay: defaultPaymentType === 'alipay',
  };
}
