'use client';

import { Clock } from 'lucide-react';
import { RECHARGE_PAGE_DISPLAY } from '@miniapp/shared';

import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import type { ContinuePaymentPrompt } from '@/lib/payment/use-payment-retry-guard';
import { formatYuanShort, paymentTypeLabel, remainingSeconds } from '@/lib/utils/payment';

/** 同商品同渠道已有未付订单时，先问用户继续付旧单还是重新下单，避免一次付款对应多张单。 */
export function ContinuePaymentDialog({ prompt }: { prompt: ContinuePaymentPrompt | null }) {
  const order = prompt?.order;
  const minutesLeft = order ? Math.max(1, Math.floor(remainingSeconds(order.expires_at) / 60)) : 0;

  return (
    <Dialog
      open={prompt !== null}
      onOpenChange={(next) => (next ? undefined : prompt?.onDismiss())}
    >
      <DialogContent
        showCloseButton={false}
        className="w-[calc(100%-2rem)] max-w-[360px] gap-0 rounded-[24px] border border-border bg-card p-5 text-left text-foreground shadow-2xl dark:border-white/[0.08] dark:bg-[#221c20] dark:text-[#f2ece5]"
      >
        <span className="inline-flex w-fit items-center gap-1.5 rounded-full bg-primary/12 px-3 py-1 text-[12px] font-medium text-primary">
          <Clock className="size-3.5 shrink-0" aria-hidden />
          还有 {minutesLeft} 分钟有效
        </span>
        <DialogTitle className="mt-4 text-[20px] font-semibold leading-7 text-foreground dark:text-[#f5efe8]">
          你有一笔订单还没付
        </DialogTitle>
        <DialogDescription className="mt-2.5 text-[13px] leading-[1.65] text-muted-foreground dark:text-[#a89e9d]">
          {order
            ? `${paymentTypeLabel(order.payment_type)} ¥${formatYuanShort(order.amount_cents)}，可以直接接着付，不用重新下单。`
            : null}
          如果刚才已经在支付宝/微信里付过款，请选继续支付，等待自动到账。
        </DialogDescription>
        <Button
          type="button"
          onClick={() => prompt?.onContinue()}
          className="mt-5 h-[52px] w-full rounded-[16px] text-[15px] font-semibold text-[#292119] shadow-none hover:brightness-105"
          style={{ backgroundColor: RECHARGE_PAGE_DISPLAY.buttonColor }}
        >
          继续支付
        </Button>
        <Button
          type="button"
          variant="ghost"
          onClick={() => prompt?.onCreateNew()}
          className="mt-2 h-11 w-full rounded-[16px] text-[13px] text-muted-foreground"
        >
          重新下单
        </Button>
      </DialogContent>
    </Dialog>
  );
}
