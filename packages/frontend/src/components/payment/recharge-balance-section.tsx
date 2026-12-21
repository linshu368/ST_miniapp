'use client';

import { Gem } from 'lucide-react';
import { formatNumber } from '@/lib/utils/payment';

interface RechargeBalanceSectionProps {
  credits: number | null;
  isError: boolean;
}

export function RechargeBalanceSection({ credits, isError }: RechargeBalanceSectionProps) {
  return (
    <section
      aria-label="当前星尘余额"
      className="relative flex min-h-[132px] items-center justify-between gap-4 border-b border-border dark:border-white/[0.07] py-5"
    >
      <div className="relative z-10 min-w-0">
        <p className="text-[11px] tracking-[0.08em] text-muted-foreground dark:text-[#b0a4a2]">
          我的星尘
        </p>
        <p className="mt-1 flex flex-wrap items-baseline gap-x-2">
          <span className="text-[38px] font-medium leading-[46px] tabular-nums tracking-[-0.045em]">
            {credits !== null ? formatNumber(credits) : '—'}
          </span>
          <span className="text-[11px] text-muted-foreground dark:text-[#b0a4a2]">可用余额</span>
        </p>
        {isError ? (
          <p className="mt-1 text-[11px] leading-5 text-muted-foreground dark:text-[#a99b9b]">
            余额暂未获取，可稍后在订单中查看到账
          </p>
        ) : null}
      </div>
      <div
        aria-hidden
        className="pointer-events-none relative grid size-[76px] shrink-0 place-items-center rounded-full border border-primary/[0.12] dark:border-[#d7bd96]/[0.12] bg-[radial-gradient(ellipse_at_center,#baa58418,transparent_70%)]"
      >
        <div className="absolute inset-2 rounded-full border border-primary/[0.07] dark:border-[#d7bd96]/[0.07]" />
        <Gem
          className="size-9 -rotate-12 text-primary/70 dark:text-[#d7bd96]/70"
          strokeWidth={0.8}
        />
        <span className="absolute right-2 top-2 size-1 rounded-full bg-primary/60 dark:bg-[#e6d3b8]/60" />
      </div>
    </section>
  );
}
