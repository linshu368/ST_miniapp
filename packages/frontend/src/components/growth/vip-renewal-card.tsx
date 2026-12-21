'use client';

import type { VipRenewalGrowthPrompt } from '@miniapp/shared';

import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { RenewalChain } from '@/components/vip/renewal-chain';
import { RenewalCountdown, useLiveRenewal } from '@/components/vip/renewal-countdown';
import { cn } from '@/lib/utils';
import { formatNumber } from '@/lib/utils/payment';
import { usualFreeChatDays } from '@/lib/vip/renewal';

/** 票券两半之间的打孔线（同 VIP 弹窗） */
const PERFORATION =
  "relative -mx-[22px] my-[18px] border-t-[1.5px] border-dashed border-[#d9b48a]/30 before:absolute before:-left-[11px] before:-top-[10px] before:size-5 before:rounded-full before:bg-[var(--scrim-notch)] before:content-[''] after:absolute after:-right-[11px] after:-top-[10px] after:size-5 after:rounded-full after:bg-[var(--scrim-notch)] after:content-['']";

/**
 * VIP 临期续费弹窗（12-18 甲方案「居中礼券」）：免费畅聊天数是主角，第二眼是省下的星尘，价格不出现（只在 VIP 付款页）。
 * 畅聊日：「8 天 连续免费畅聊」+ 连接条；最后 48 小时：倒计时 +「6 天 免费畅聊」。
 */
export function VipRenewalCard({
  prompt,
  onAccept,
  onDismiss,
}: {
  prompt: VipRenewalGrowthPrompt;
  onAccept: () => void;
  onDismiss: () => void;
}) {
  const live = useLiveRenewal(prompt.offer);
  if (!live) return null;
  const { offer, chain, label } = live;
  const chained = live.phase === 'vip_day' && chain !== null;
  const usual = usualFreeChatDays(offer);
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onDismiss())}>
      <DialogContent
        showCloseButton={false}
        data-growth-prompt="vip_renewal"
        data-vip-renewal-phase={live.phase}
        onOpenAutoFocus={(event) => event.preventDefault()}
        className="dark w-[calc(100%-56px)] max-w-[340px] gap-0 rounded-[26px] border border-[#d9b48a]/40 bg-[linear-gradient(180deg,#33281f,#261f25_42%)] px-[22px] pb-2.5 pt-[26px] text-center shadow-[0_24px_60px_rgba(0,0,0,0.55),0_0_60px_rgba(217,165,105,0.12)] sm:rounded-[26px]"
      >
        <p className="text-xs text-[#a5959e]">
          {chained ? (
            '今天是畅聊日 · 现在续费'
          ) : (
            <>
              {label}还剩{' '}
              <RenewalCountdown
                endsAtMs={live.endsAtMs}
                format="hms"
                className="font-bold text-[#f2d4a7]"
              />
            </>
          )}
        </p>
        <p className="mt-3 flex items-baseline justify-center gap-1.5">
          <span className="bg-[linear-gradient(180deg,#e2f6ff,#7cc8ee_55%,#3d9fd0)] bg-clip-text text-[58px] font-extrabold leading-none tracking-tight text-transparent tabular-nums">
            {chained ? chain.days : offer.free_chat_days}
          </span>
          <span className="text-lg font-bold text-[#7cc8ee]">天</span>
        </p>
        <DialogTitle className="mt-2 text-[19px] font-bold text-[#ece3e7]">
          {chained ? '连续免费畅聊' : '免费畅聊'}
        </DialogTitle>
        {chained ? (
          <RenewalChain offer={offer} chain={chain} onTicket className="text-left" />
        ) : (
          <DialogDescription className="mt-1.5 text-[13px] text-[#a5959e]">
            {usual ? `续费多送 ${offer.free_chat_days - usual} 天，平时 ${usual} 天` : '续费立享'}
          </DialogDescription>
        )}
        <div aria-hidden className={PERFORATION} />
        <div className="-mt-0.5 mb-4">
          <span className="inline-block rounded-full border border-[#f2d4a7]/40 bg-[linear-gradient(90deg,rgba(242,212,167,0.18),rgba(242,212,167,0.06))] px-3.5 py-1.5 text-[13.5px] text-[#f6dcb2]">
            {label}，立省
            <b className="mx-0.5 text-base font-extrabold tabular-nums">
              {formatNumber(offer.saved_credits)}
            </b>
            星尘
          </span>
          {offer.bonus_credits > 0 ? (
            <p className="mt-[7px] text-xs text-[#8d7c84]">
              照样送 {formatNumber(offer.bonus_credits)} 星尘
            </p>
          ) : null}
        </div>
        {chained ? (
          <DialogDescription className="sr-only">
            现在续费，{chain.days} 天连续免费畅聊
          </DialogDescription>
        ) : null}
        <button
          type="button"
          onClick={onAccept}
          className={cn(
            'growth-cta-sheen relative flex h-[54px] w-full items-center justify-center overflow-hidden rounded-2xl text-[17px] font-extrabold tracking-wide text-[#2a1c10] transition-transform active:scale-[0.98]',
            'bg-[linear-gradient(180deg,#f2d4a7,#d7ac78_60%,#c4935f)] shadow-[0_10px_28px_rgba(217,165,105,0.35),inset_0_1px_0_rgba(255,255,255,0.55)]',
            'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#f2d4a7] focus-visible:ring-offset-2 focus-visible:ring-offset-[#261f25]'
          )}
        >
          {label}续费
        </button>
        <button
          type="button"
          onClick={onDismiss}
          className="mx-auto mt-1 block min-h-11 px-5 text-[13px] text-[#948790] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          以后再说
        </button>
      </DialogContent>
    </Dialog>
  );
}
