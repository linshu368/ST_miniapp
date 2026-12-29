'use client';

import { useCallback, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import type { FirstRechargeOffer, PaymentPlan, PaymentType, VipPlan } from '@miniapp/shared';

import { Sheet, SheetContent } from '@/components/ui/sheet';
import { ContinuePaymentDialog } from '@/components/payment/continue-payment-dialog';
import {
  PrimaryCreditOption,
  SheetCheckoutFooter,
  SheetHeaderSection,
  VipQuickOption,
} from '@/components/payment/in-chat-checkout-cards';
import { TelegramVpnNoticeDialog } from '@/components/payment/telegram-vpn-notice-dialog';
import { useCheckoutPaymentType } from '@/hooks/use-checkout-payment-type';
import { ApiClientError } from '@/lib/api/client';
import { useCreatePaymentOrderMutation, usePaymentPlansQuery } from '@/lib/api/payment';
import { useVipStatusQuery } from '@/lib/api/vip';
import { useIsGuest } from '@/lib/auth/session';
import { openCreatedPayment } from '@/lib/payment/open-created-payment';
import { markTelegramVpnNoticeConfirmed } from '@/lib/payment/open-storage';
import { usePaymentRetryGuard, useSlowPendingHint } from '@/lib/payment/use-payment-retry-guard';
import { feedbackAfterPaint, startAction } from '@/lib/perf/action-tracker';
import { trackPaymentOrderCreate } from '@/lib/perf/payment-timing';
import { currentClientSurface } from '@/lib/policy/defaults';
import { useHaptic } from '@/lib/telegram';
import { resolveCheckoutCreateError, safePaymentReturnTo } from '@/lib/utils/payment';
import {
  resolveCheckoutSelection,
  selectionKey,
  type CheckoutSelection,
} from '@/lib/vip/presentation';
import { useInChatCheckoutStore } from '@/stores/in-chat-checkout-store';

export interface InChatCheckoutSheetProps {
  characterName?: string;
  characterAvatarUrl?: string | null;
}

function useQuickPlanSelection(input: {
  selectedKey: string | null;
  firstRechargeOffer: FirstRechargeOffer | null;
  fallbackCreditPlan: PaymentPlan | null;
  vipPlansRaw: VipPlan[] | undefined;
  vipActive: boolean;
}) {
  const primaryCreditPlan = input.firstRechargeOffer?.plan ?? input.fallbackCreditPlan;
  const monthlyVipPlan = useMemo(() => {
    const plan = input.vipPlansRaw?.find((item) => item.id === 'month');
    return plan?.available && !input.vipActive ? plan : null;
  }, [input.vipPlansRaw, input.vipActive]);

  const creditPlans = useMemo(
    () => (primaryCreditPlan ? [primaryCreditPlan] : []),
    [primaryCreditPlan]
  );
  const vipPlans = useMemo(() => (monthlyVipPlan ? [monthlyVipPlan] : []), [monthlyVipPlan]);
  const defaultKey = primaryCreditPlan
    ? selectionKey('credits', primaryCreditPlan.id)
    : monthlyVipPlan
      ? selectionKey('vip', monthlyVipPlan.id)
      : null;

  const selection = useMemo(() => {
    const candidate = resolveCheckoutSelection({
      selectedKey: input.selectedKey ?? defaultKey,
      creditPlans,
      vipPlans,
    });
    return (
      candidate ?? resolveCheckoutSelection({ selectedKey: defaultKey, creditPlans, vipPlans })
    );
  }, [input.selectedKey, defaultKey, creditPlans, vipPlans]);

  return { monthlyVipPlan, selection };
}

function useSubmitQuickOrder(input: {
  selection: CheckoutSelection | null;
  paymentType: PaymentType;
  paymentAvailable: boolean;
  isError: boolean;
  returnTo: string | null;
  closeSheet: () => void;
  resetSelection: () => void;
  refetchPlans: () => Promise<unknown>;
  setCheckoutError: (msg: string | null) => void;
}) {
  const router = useRouter();
  const { impact, notification } = useHaptic();
  const createOrder = useCreatePaymentOrderMutation();
  const submitLock = useRef(false);
  const {
    selection,
    paymentType,
    paymentAvailable,
    isError,
    returnTo,
    closeSheet,
    resetSelection,
    refetchPlans,
    setCheckoutError,
  } = input;

  const handleSubmit = useCallback(async () => {
    if (
      !selection?.available ||
      !paymentAvailable ||
      isError ||
      createOrder.isPending ||
      submitLock.current
    ) {
      return;
    }
    submitLock.current = true;
    impact('light');
    setCheckoutError(null);
    const submitAction = startAction(
      selection.kind === 'vip' ? 'vip_create_order' : 'recharge_create_order'
    );
    try {
      const { result, clickedAt } = await trackPaymentOrderCreate(
        { paymentType, productType: selection.kind },
        () => {
          const creating = createOrder.mutateAsync({
            plan_id: selection.id,
            payment_type: paymentType,
          });
          feedbackAfterPaint(submitAction);
          return creating;
        }
      );
      closeSheet();
      openCreatedPayment({ router, result, returnTo, clickedAt });
    } catch (error) {
      notification('error');
      const resolved = resolveCheckoutCreateError(
        error instanceof ApiClientError ? error : null,
        selection.kind === 'credits'
      );
      setCheckoutError(resolved.message);
      if (resolved.resetFirstRecharge) {
        resetSelection();
        void refetchPlans();
      }
    } finally {
      submitLock.current = false;
    }
  }, [
    selection,
    paymentAvailable,
    isError,
    createOrder,
    impact,
    setCheckoutError,
    paymentType,
    closeSheet,
    router,
    returnTo,
    notification,
    resetSelection,
    refetchPlans,
  ]);

  return { createOrder, handleSubmit };
}

function useInChatCheckoutModel() {
  const router = useRouter();
  const { whisper, impact } = useHaptic();
  const open = useInChatCheckoutStore((s) => s.open);
  const rawReturnTo = useInChatCheckoutStore((s) => s.returnTo);
  const requiredCredits = useInChatCheckoutStore((s) => s.requiredCredits);
  const fallbackHref = useInChatCheckoutStore((s) => s.fallbackHref);
  const closeSheet = useInChatCheckoutStore((s) => s.closeSheet);

  const returnTo = safePaymentReturnTo(rawReturnTo);
  const plansQuery = usePaymentPlansQuery({ enabled: open, priority: 'critical' });
  const vipStatus = useVipStatusQuery({ enabled: open, priority: 'critical' });
  const isGuest = useIsGuest();

  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [vpnNoticeOpen, setVpnNoticeOpen] = useState(false);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);

  const firstRechargeOffer = plansQuery.data?.first_recharge_offer ?? null;
  const fallbackCreditPlan = plansQuery.data?.plans?.[0] ?? null;
  const { monthlyVipPlan, selection } = useQuickPlanSelection({
    selectedKey,
    firstRechargeOffer,
    fallbackCreditPlan,
    vipPlansRaw: plansQuery.data?.vip_plans,
    vipActive: vipStatus.data?.active === true,
  });

  const checkout = useCheckoutPaymentType(plansQuery.data?.payment_channels, null);
  const paymentAvailable = checkout.paymentTypes.includes(checkout.paymentType);
  const productType: 'credits' | 'vip' = selection?.kind === 'vip' ? 'vip' : 'credits';
  const resetSelection = useCallback(() => setSelectedKey(null), []);

  const { createOrder, handleSubmit } = useSubmitQuickOrder({
    selection,
    paymentType: checkout.paymentType,
    paymentAvailable,
    isError: plansQuery.isError,
    returnTo,
    closeSheet,
    resetSelection,
    refetchPlans: plansQuery.refetch,
    setCheckoutError,
  });

  const retryGuard = usePaymentRetryGuard({
    enabled: open && !isGuest,
    productType,
    productId: selection?.id,
    paymentType: checkout.paymentType,
    returnTo,
  });
  const slowCreating = useSlowPendingHint(createOrder.isPending);

  const handlePayClick = () => {
    if (!selection?.available || !paymentAvailable || plansQuery.isError || createOrder.isPending) {
      return;
    }
    retryGuard.guardPay(() => {
      if (currentClientSurface() !== 'telegram' || retryGuard.skipVpnNotice) {
        void handleSubmit();
        return;
      }
      impact('light');
      setVpnNoticeOpen(true);
    });
  };

  return {
    open,
    requiredCredits,
    closeSheet,
    firstRechargeOffer,
    fallbackCreditPlan,
    monthlyVipPlan,
    selection,
    checkout,
    paymentAvailable,
    productType,
    isError: plansQuery.isError,
    pending: createOrder.isPending,
    slowCreating,
    checkoutError,
    retryGuard,
    vpnNoticeOpen,
    setVpnNoticeOpen,
    handleSubmit,
    handlePayClick,
    selectPlan: (key: string) => {
      whisper();
      setCheckoutError(null);
      setSelectedKey(key);
    },
    selectPaymentType: (type: PaymentType) => {
      whisper();
      checkout.setPaymentType(type);
    },
    showAllChannels: () => {
      whisper();
      checkout.showAllPaymentTypes();
    },
    viewAllPlans: () => {
      closeSheet();
      router.push(fallbackHref ?? '/profile/recharge');
    },
  };
}

/**
 * [EXP: stage4-2026-12-29-in-chat-checkout] 聊天室内原位一键续聊抽屉。
 * 断粮时不跳离会话、不丢草稿，仅保留「首充破冰/入门星尘 + VIP 月卡」二选一与一键建单。
 */
export function InChatCheckoutSheet({
  characterName,
  characterAvatarUrl,
}: InChatCheckoutSheetProps) {
  const m = useInChatCheckoutModel();
  return (
    <>
      <Sheet open={m.open} onOpenChange={(next) => (next ? undefined : m.closeSheet())}>
        <SheetContent
          side="bottom"
          className="mx-auto max-h-[88dvh] max-w-md overflow-y-auto rounded-t-[24px] border-border dark:border-white/10 bg-card dark:bg-[#1e1a1e] px-5 pb-[calc(env(safe-area-inset-bottom)+1rem)] pt-4 text-foreground dark:text-[#f2ece5]"
        >
          <SheetHeaderSection
            characterName={characterName}
            characterAvatarUrl={characterAvatarUrl}
            requiredCredits={m.requiredCredits}
            onClose={m.closeSheet}
          />
          <div role="radiogroup" aria-label="快捷续聊套餐" className="mt-4 flex flex-col gap-2.5">
            <PrimaryCreditOption
              offer={m.firstRechargeOffer}
              fallbackPlan={m.fallbackCreditPlan}
              selection={m.selection}
              disabled={m.pending}
              onSelect={m.selectPlan}
            />
            {m.monthlyVipPlan ? (
              <VipQuickOption
                plan={m.monthlyVipPlan}
                selected={m.selection?.kind === 'vip' && m.selection.id === m.monthlyVipPlan.id}
                disabled={m.pending}
                onSelect={() => m.selectPlan(selectionKey('vip', m.monthlyVipPlan!.id))}
              />
            ) : null}
          </div>
          <SheetCheckoutFooter
            checkout={m.checkout}
            paymentType={m.checkout.paymentType}
            paymentTypes={m.checkout.paymentTypes}
            paymentAvailable={m.paymentAvailable}
            selection={m.selection}
            isError={m.isError}
            pending={m.pending}
            slowCreating={m.slowCreating}
            checkoutError={m.checkoutError}
            supportHintVisible={m.retryGuard.supportHintVisible}
            productType={m.productType}
            onSelectPaymentType={m.selectPaymentType}
            onShowAllPaymentTypes={m.showAllChannels}
            onPayClick={m.handlePayClick}
            onViewAllPlans={m.viewAllPlans}
          />
        </SheetContent>
      </Sheet>
      <ContinuePaymentDialog prompt={m.retryGuard.prompt} />
      <TelegramVpnNoticeDialog
        open={m.vpnNoticeOpen}
        paymentType={m.checkout.paymentType}
        priceCents={m.selection?.priceCents}
        pending={m.pending}
        onDismiss={() => m.setVpnNoticeOpen(false)}
        onConfirm={() => {
          markTelegramVpnNoticeConfirmed();
          m.setVpnNoticeOpen(false);
          void m.handleSubmit();
        }}
      />
    </>
  );
}
