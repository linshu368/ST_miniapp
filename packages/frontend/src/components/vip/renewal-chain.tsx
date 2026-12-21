import type { VipRenewalOffer } from '@miniapp/shared';

import { cn } from '@/lib/utils';
import { beijingClock } from '@/lib/vip/renewal';

/**
 * 「周四 | 续费送 6 天 | 周四」连接条：畅聊日 + 送的天数 + 下一次畅聊日首尾相接，下面写起止时刻。
 * onTicket 用在深色礼券上（固定深色配色），其余跟随昼夜。
 */
export function RenewalChain({
  offer,
  chain,
  onTicket = false,
  className,
}: {
  offer: VipRenewalOffer;
  chain: NonNullable<VipRenewalOffer['chain']>;
  onTicket?: boolean;
  className?: string;
}) {
  const weekday = offer.vip_day ? beijingClock(offer.vip_day.starts_at).weekday : '畅聊日';
  const start = beijingClock(chain.starts_at);
  const end = beijingClock(chain.ends_at);
  const day = cn(
    'grid place-items-center rounded-[7px] border text-[11px] font-bold',
    onTicket
      ? 'border-[#7cc8ee]/35 bg-[#7cc8ee]/[0.14] text-[#9fd3ee]'
      : 'border-free-zone/35 bg-free-zone/[0.14] text-free-zone'
  );
  return (
    <div className={cn('mt-3', className)}>
      <div
        className="grid h-[26px] grid-cols-[1fr_6fr_1fr] gap-[3px]"
        aria-label={`${start.md} ${start.hm} 到 ${end.md} ${end.hm} 连续 ${chain.days} 天免费畅聊`}
      >
        <span className={day}>{weekday}</span>
        <span
          className={cn(
            'grid place-items-center rounded-[7px] text-[11px] font-bold',
            onTicket
              ? 'bg-[linear-gradient(90deg,#9fd8f2,#6cbde6)] text-[#0b2f42]'
              : 'bg-free-zone/80 text-background'
          )}
        >
          续费送 {offer.free_chat_days} 天
        </span>
        <span className={day}>{weekday}</span>
      </div>
      <div
        className={cn(
          'mt-1 flex justify-between text-[10.5px] tabular-nums',
          onTicket ? 'text-[#8f8189]' : 'text-muted-foreground'
        )}
      >
        <span>
          {start.md} {start.hm}
        </span>
        <span>
          {end.md} {end.hm}
        </span>
      </div>
    </div>
  );
}
