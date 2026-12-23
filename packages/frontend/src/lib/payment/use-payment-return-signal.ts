'use client';

import { useEffect, useState } from 'react';

export type PaymentReturnTrigger = 'returned' | 'lingered';

const LINGER_MS = 20_000;
/** 建单后这么久以上才重新挂载订单页，视为用户已从收银台回来（Web 整页跳转返回的情况）。 */
const RETURNED_ON_MOUNT_MS = 8_000;

const RETURN_EVENTS = [
  'st_android_payment_closed',
  'st_android_payment_returned',
  'st_app_resumed',
];

/**
 * 判断用户是否已经离开去付款又回到了订单页。三端信号不同：
 * - Telegram：openLink 外部打开，回到 TG 时 visibility/focus 恢复；
 * - Web：整页跳转收银台，返回时订单页重新挂载（由调用方用建单时间判断）；
 * - Android：支付在原生弹层里，页面 visibility 不变，只能靠弹层关闭/返回与 App 回前台事件。
 * 都没捕捉到时，停留 20 秒兜底。
 */
export function usePaymentReturnSignal(input: {
  active: boolean;
  /** 点击支付（或建单）的时间戳；用于识别 Web 回跳后的重新挂载。 */
  startedAt: number | null;
  paymentReturnedParam: boolean;
}): PaymentReturnTrigger | null {
  const { active, startedAt, paymentReturnedParam } = input;
  const [trigger, setTrigger] = useState<PaymentReturnTrigger | null>(null);

  useEffect(() => {
    if (!active) return;
    const mark = (next: PaymentReturnTrigger) => setTrigger((prev) => prev ?? next);
    if (
      paymentReturnedParam ||
      (startedAt !== null && Date.now() - startedAt > RETURNED_ON_MOUNT_MS)
    ) {
      mark('returned');
    }

    let wasHidden = false;
    let wasBlurred = false;
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') wasHidden = true;
      else if (wasHidden) mark('returned');
    };
    const onBlur = () => {
      wasBlurred = true;
    };
    const onFocus = () => {
      if (wasBlurred) mark('returned');
    };
    const onReturnEvent = () => mark('returned');
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('blur', onBlur);
    window.addEventListener('focus', onFocus);
    for (const name of RETURN_EVENTS) window.addEventListener(name, onReturnEvent);
    const timer = window.setTimeout(() => mark('lingered'), LINGER_MS);

    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('focus', onFocus);
      for (const name of RETURN_EVENTS) window.removeEventListener(name, onReturnEvent);
      window.clearTimeout(timer);
    };
  }, [active, paymentReturnedParam, startedAt]);

  return active ? trigger : null;
}
