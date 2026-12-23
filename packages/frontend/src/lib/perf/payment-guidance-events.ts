import type { PaymentProductType, PaymentType } from '@miniapp/shared';

import { recordEngineeringEvent } from './grafana';

export type PaymentGuidanceAction =
  | 'return_guidance_shown'
  | 'reopen_payment'
  | 'switch_channel'
  | 'continue_prompt_shown'
  | 'continue_old_order'
  | 'create_new_order'
  | 'support_hint_shown'
  | 'contact_support';

export type PaymentGuidanceTrigger = 'returned' | 'lingered' | 'checkout' | 'terminal';

/** 支付引导交互埋点；只带低基数枚举，严禁传订单号、用户 ID 或支付链接。 */
export function recordPaymentGuidance(input: {
  action: PaymentGuidanceAction;
  trigger: PaymentGuidanceTrigger;
  paymentType?: PaymentType;
  productType?: PaymentProductType;
}): void {
  try {
    recordEngineeringEvent('payment.guidance', {
      guidance_action: input.action,
      guidance_trigger: input.trigger,
      ...(input.paymentType ? { payment_type: input.paymentType } : {}),
      product_type: input.productType ?? 'credits',
    });
  } catch {
    // 观测失败不影响支付操作。
  }
}
