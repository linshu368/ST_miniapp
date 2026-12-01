import { useEffect, useMemo, useState } from 'react';
import type { PaymentChannelsConfig, PaymentType } from '@miniapp/shared';

import { collapsedPaymentTypes } from '@/lib/utils/payment';

/** 充值页与 VIP 页共用的支付方式选择状态。展开不持久化，每次进页面重新收起。 */
export function useCheckoutPaymentType(channels: PaymentChannelsConfig | undefined) {
  const [paymentType, setPaymentType] = useState<PaymentType>('alipay');
  const [showAll, setShowAll] = useState(false);
  const paymentTypes = useMemo<PaymentType[]>(() => {
    if (!channels) return ['alipay'];
    return (['alipay', 'wxpay'] as const).filter((type) =>
      type === 'alipay' ? channels.alipay_enabled : channels.wxpay_enabled
    );
  }, [channels]);
  const defaultPaymentType = channels?.default_payment_type ?? 'alipay';

  useEffect(() => {
    if (!paymentTypes.includes(paymentType)) setPaymentType(defaultPaymentType);
  }, [defaultPaymentType, paymentType, paymentTypes]);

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
