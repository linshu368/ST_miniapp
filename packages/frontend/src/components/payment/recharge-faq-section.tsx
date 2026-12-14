'use client';

import Link from 'next/link';
import { ChevronRight, MessageCircle } from 'lucide-react';
import { RECHARGE_PAGE_DISPLAY } from '@miniapp/shared';

export function RechargeFaqSection({
  inviteEntryEnabled,
  onOpenInvite,
}: {
  inviteEntryEnabled: boolean;
  onOpenInvite: () => void;
}) {
  return (
    <>
      <section
        aria-label="充值说明"
        className="mt-5 divide-y divide-border dark:divide-white/[0.06] text-[11px] text-muted-foreground dark:text-[#ad9fa0]"
      >
        <details className="group">
          <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 py-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:focus-visible:ring-[#d7bfa1] [&::-webkit-details-marker]:hidden">
            星尘和 VIP 有什么区别？
            <ChevronRight
              className="size-3.5 shrink-0 transition-transform group-open:rotate-90 motion-reduce:transition-none"
              aria-hidden
            />
          </summary>
          <p className="pb-4 leading-6">
            星尘用于对话与生成等功能；VIP
            提供会员专属权益。充值和开通会员可以搭配使用，本次只购买你选择的星尘套餐。
          </p>
        </details>
        <details className="group">
          <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 py-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:focus-visible:ring-[#d7bfa1] [&::-webkit-details-marker]:hidden">
            付款后，星尘什么时候到账？
            <ChevronRight
              className="size-3.5 shrink-0 transition-transform group-open:rotate-90 motion-reduce:transition-none"
              aria-hidden
            />
          </summary>
          <p className="pb-4 leading-6">
            {RECHARGE_PAGE_DISPLAY.pendingArrivalHint}
            。可在右上角「订单」查看进度；如遇到问题，可以联系在线客服。
          </p>
        </details>
      </section>
      <div className="mt-2 flex min-h-11 flex-wrap items-center justify-between gap-x-4 gap-y-1 text-[11px] text-muted-foreground dark:text-[#ad9fa0]">
        <Link
          href="/profile/support"
          className="inline-flex min-h-11 items-center gap-1.5 hover:text-primary dark:hover:text-[#e6d3b8]"
        >
          <MessageCircle className="size-3.5" aria-hidden />
          充值遇到问题？联系客服
        </Link>
        {inviteEntryEnabled ? (
          <button
            type="button"
            onClick={onOpenInvite}
            className="inline-flex min-h-11 items-center gap-1 hover:text-primary dark:hover:text-[#e6d3b8]"
          >
            邀请送畅聊
            <ChevronRight className="size-3" aria-hidden />
          </button>
        ) : null}
      </div>
    </>
  );
}
