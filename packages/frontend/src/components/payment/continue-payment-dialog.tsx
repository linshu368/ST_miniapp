'use client';

import { Clock } from 'lucide-react';
import { RECHARGE_PAGE_DISPLAY } from '@miniapp/shared';

import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import type { ContinuePaymentPrompt } from '@/lib/payment/use-payment-retry-guard';
import { formatYuanShort, paymentTypeLabel, remainingSeconds } from '@/lib/utils/payment';

/** 同商品同渠道已有未付订单时，先问用户继续付旧单、换渠道还是重新下单，避免一次付款对应多张单或卡在单渠道死循环。 */
export function ContinuePaymentDialog({ prompt }: { prompt: ContinuePaymentPrompt | null }) {
  const order = prompt?.order;
  const minutesLeft = order ? Math.max(1, Math.floor(remainingSeconds(order.expires_at) / 60)) : 0;
  const switchChannel = prompt?.switchChannel;
  const emphasizeSwitch = Boolean(switchChannel?.emphasized);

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
          {emphasizeSwitch && order
            ? `${paymentTypeLabel(order.payment_type)}没弹出来？换一种方式试试`
            : '你有一笔订单还没付'}
        </DialogTitle>
        <DialogDescription className="mt-2.5 text-[13px] leading-[1.65] text-muted-foreground dark:text-[#a89e9d]">
          {order
            ? emphasizeSwitch && switchChannel
              ? `刚才的${paymentTypeLabel(order.payment_type)} ¥${formatYuanShort(order.amount_cents)} 未完成，直接点「${switchChannel.label}」会自动归档旧单并换渠道付款。`
              : `${paymentTypeLabel(order.payment_type)} ¥${formatYuanShort(order.amount_cents)}，点「继续支付」会为你刷新支付链接接着付，并自动归档旧单。`
            : null}
          如果刚才已经在支付宝/微信里扣过款，请点「查看原订单」等待自动到账，避免重复付款。
        </DialogDescription>
        {prompt?.retryError ? (
          <p className="mt-3 rounded-xl border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
            {prompt.retryError}
          </p>
        ) : null}
        {emphasizeSwitch && switchChannel ? (
          <>
            <Button
              type="button"
              disabled={prompt?.retrying}
              onClick={() => switchChannel.onSwitch()}
              className="mt-5 h-[52px] w-full rounded-[16px] text-[15px] font-semibold text-[#292119] shadow-none hover:brightness-105 disabled:opacity-60"
              style={{ backgroundColor: RECHARGE_PAGE_DISPLAY.buttonColor }}
            >
              {prompt?.retrying ? '正在切换支付方式…' : switchChannel.label}
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={prompt?.retrying}
              onClick={() => prompt?.onContinue()}
              className="mt-2 h-11 w-full rounded-[16px] border-border text-[13px] text-foreground"
            >
              {prompt?.retrying ? '正在获取新支付页…' : '继续原渠道支付'}
            </Button>
          </>
        ) : (
          <>
            <Button
              type="button"
              disabled={prompt?.retrying}
              onClick={() => prompt?.onContinue()}
              className="mt-5 h-[52px] w-full rounded-[16px] text-[15px] font-semibold text-[#292119] shadow-none hover:brightness-105 disabled:opacity-60"
              style={{ backgroundColor: RECHARGE_PAGE_DISPLAY.buttonColor }}
            >
              {prompt?.retrying ? '正在获取新支付页…' : '继续支付'}
            </Button>
            {switchChannel ? (
              <Button
                type="button"
                variant="outline"
                disabled={prompt?.retrying}
                onClick={() => switchChannel.onSwitch()}
                className="mt-2 h-11 w-full rounded-[16px] border-border text-[13px] font-medium text-foreground"
              >
                {prompt?.retrying ? '正在切换支付方式…' : switchChannel.label}
              </Button>
            ) : null}
          </>
        )}
        <Button
          type="button"
          variant="outline"
          disabled={prompt?.retrying}
          onClick={() => prompt?.onViewOrder()}
          className="mt-2 h-11 w-full rounded-[16px] border-border text-[13px] text-foreground"
        >
          查看原订单（如已扣款点此）
        </Button>
        <Button
          type="button"
          variant="ghost"
          disabled={prompt?.retrying}
          onClick={() => prompt?.onCreateNew()}
          className="mt-1 h-10 w-full rounded-[16px] text-[13px] text-muted-foreground"
        >
          重新下单
        </Button>
      </DialogContent>
    </Dialog>
  );
}
