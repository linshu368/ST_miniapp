'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Crown, X } from 'lucide-react';

import { RewardToast } from '@/components/growth/reward-toast';
import { useVipStatusQuery, vipKeys } from '@/lib/api/vip';
import { useAfterFirstScreen } from '@/lib/after-first-screen';
import { closeRenewalStripToday, isRenewalStripClosedToday } from '@/lib/vip/renewal';
import { useQueryClient } from '@tanstack/react-query';

import { RenewalCountdown, useLiveRenewal } from './renewal-countdown';

const TOAST_MS = 1800;

/**
 * 发现页顶部的续费细条：只在畅聊日（能连上）和最后 48 小时出现，× 关掉当天不再显示（按北京日期记在本机）。
 * 会员状态是后台优先级查询，首屏之后才发，不挡大厅首屏。
 */
export function VipRenewalStrip() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const ready = useAfterFirstScreen();
  const vip = useVipStatusQuery({ enabled: ready });
  const refresh = useCallback(
    () => void queryClient.invalidateQueries({ queryKey: vipKeys.status }),
    [queryClient]
  );
  const live = useLiveRenewal(vip.data?.renewal_offer, refresh);
  const [closed, setClosed] = useState<boolean | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    setClosed(isRenewalStripClosedToday(Date.now()));
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), TOAST_MS);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const chained = live?.phase === 'vip_day';
  const visible = closed === false && live !== null && live.phase !== 'open';

  return (
    <>
      {visible ? (
        <div className="relative mx-3 mb-2.5 mt-1 sm:mx-6 lg:mx-8">
          <button
            type="button"
            data-vip-renewal-strip={live.phase}
            onClick={() => router.push('/vip?returnTo=%2Fcharacters')}
            className="flex min-h-11 w-full items-center gap-2 rounded-xl border border-[#f2d4a7]/35 bg-[linear-gradient(90deg,#3a2c22,#2a2127)] py-2 pl-3 pr-10 text-left text-[12.5px] text-[#e6cdb0] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#f2d4a7]"
          >
            <Crown className="size-4 shrink-0 text-[#f2d4a7]" strokeWidth={1.6} aria-hidden />
            {chained ? (
              <span className="min-w-0 leading-snug">
                今天续费，免费畅聊
                <b className="font-extrabold text-[#9fd3ee]">连续 {live.chain?.days} 天</b>
              </span>
            ) : (
              <span className="min-w-0 leading-snug">
                {live.label}还剩{' '}
                <RenewalCountdown
                  endsAtMs={live.endsAtMs}
                  format="hms"
                  className="text-[13.5px] font-extrabold text-[#f6dcb2]"
                />{' '}
                · 送 <b className="font-extrabold text-[#9fd3ee]">{live.offer.free_chat_days} 天</b>
                畅聊
              </span>
            )}
            <span className="ml-auto shrink-0 whitespace-nowrap font-bold text-[#f2d4a7]">
              {chained ? `${live.label}续费 ›` : '续费 ›'}
            </span>
          </button>
          <button
            type="button"
            aria-label="今天不再显示"
            onClick={() => {
              closeRenewalStripToday(Date.now());
              setClosed(true);
              setToast('今天不再显示');
            }}
            className="absolute inset-y-0 right-0 grid w-10 place-items-center rounded-r-xl text-[#8d7c74] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#f2d4a7]"
          >
            <X className="size-4" aria-hidden />
          </button>
        </div>
      ) : null}
      <RewardToast message={toast} />
    </>
  );
}
