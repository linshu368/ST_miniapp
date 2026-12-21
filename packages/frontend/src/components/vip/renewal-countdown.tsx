'use client';

import { useEffect, useState } from 'react';
import type { VipRenewalOffer } from '@miniapp/shared';

import { cn } from '@/lib/utils';
import { formatDayHours, formatHms, liveRenewal, type LiveRenewal } from '@/lib/vip/renewal';

/** 每秒刷新的「现在」；只在挂载且 ticking 时计时，组件卸载就停。 */
export function useNowTicker(ticking: boolean, intervalMs = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!ticking) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), intervalMs);
    return () => window.clearInterval(timer);
  }, [ticking, intervalMs]);
  return now;
}

/**
 * 此刻有效的续费优惠：随时间换阶段、到期即消失。onExpire 在到期那一刻调一次（让页面重新取会员状态，
 * 免得还按续费价展示，而服务端已按原价下单）。
 */
export function useLiveRenewal(
  offer: VipRenewalOffer | null | undefined,
  onExpire?: () => void
): LiveRenewal | null {
  const now = useNowTicker(Boolean(offer), 30_000);
  const live = liveRenewal(offer, now);
  const endsAt = offer ? Date.parse(offer.ends_at) : Number.NaN;
  useEffect(() => {
    if (!Number.isFinite(endsAt) || !onExpire) return;
    const wait = endsAt - Date.now();
    if (wait <= 0) return;
    // setTimeout 最长约 24.8 天，窗口只有 7 天
    const timer = window.setTimeout(onExpire, wait + 500);
    return () => window.clearTimeout(timer);
  }, [endsAt, onExpire]);
  return live;
}

export function RenewalCountdown({
  endsAtMs,
  format,
  className,
}: {
  endsAtMs: number;
  /** hms = 时分秒（最后 48 小时）；dh = 几天几小时 */
  format: 'hms' | 'dh';
  className?: string;
}) {
  const now = useNowTicker(true, format === 'hms' ? 1000 : 60_000);
  const left = endsAtMs - now;
  return (
    <span className={cn('tabular-nums', className)}>
      {format === 'hms' ? formatHms(left) : formatDayHours(left)}
    </span>
  );
}
