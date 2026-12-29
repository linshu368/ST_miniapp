'use client';

import dynamic from 'next/dynamic';
import { useEffect, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';

import { fetchPaymentPlansForInChatCheckout } from '@/lib/api/payment';
import {
  rechargePath,
  registerInChatRechargeInterceptor,
  type RechargeRedirectInput,
  type RechargeRouter,
} from '@/lib/recharge-redirect';
import { useInChatCheckoutStore } from '@/stores/in-chat-checkout-store';

const InChatCheckoutSheet = dynamic(
  () => import('./in-chat-checkout-sheet').then((m) => m.InChatCheckoutSheet),
  { ssr: false }
);

/**
 * [EXP: stage4-2026-12-29-in-chat-checkout] 挂载在已登录聊天页的轻量宿主：
 * - 同步注册断粮拦截器（零竞态），未触发断粮或命中 Control 时不加载抽屉组件 chunk；
 * - 触发断粮时单飞拉取 /api/payment/plans?trigger=in_chat_insufficient 完成服务端对称入组，
 *   命中 Treatment 则原位拉起抽屉，Control 或请求异常/超时则立即回退原跳转充值页。
 */
export function InChatCheckoutHost({
  characterName,
  characterAvatarUrl,
}: {
  characterName?: string;
  characterAvatarUrl?: string | null;
}) {
  const queryClient = useQueryClient();
  const hasOpened = useInChatCheckoutStore((s) => s.hasOpened);
  const resolvingRef = useRef(false);

  useEffect(() => {
    let mounted = true;
    const handleIntercept = (router: RechargeRouter, input: RechargeRedirectInput) => {
      if (resolvingRef.current || useInChatCheckoutStore.getState().open) return;
      resolvingRef.current = true;
      const fallbackHref = rechargePath(input);

      void fetchPaymentPlansForInChatCheckout(queryClient)
        .then((data) => {
          if (!mounted) return;
          if (data.in_chat_checkout?.enabled === true) {
            useInChatCheckoutStore.getState().openSheet({
              returnTo: input.returnTo,
              requiredCredits: input.requiredCredits,
              fallbackHref,
            });
            return;
          }
          router.push(fallbackHref);
        })
        .catch(() => {
          if (mounted) router.push(fallbackHref);
        })
        .finally(() => {
          resolvingRef.current = false;
        });
    };

    const unregister = registerInChatRechargeInterceptor(handleIntercept);
    return () => {
      mounted = false;
      resolvingRef.current = false;
      unregister();
      useInChatCheckoutStore.getState().closeSheet();
    };
  }, [queryClient]);

  if (!hasOpened) return null;
  return (
    <InChatCheckoutSheet characterName={characterName} characterAvatarUrl={characterAvatarUrl} />
  );
}
