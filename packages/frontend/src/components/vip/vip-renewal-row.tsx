import { formatNumber } from '@/lib/utils/payment';
import { cn } from '@/lib/utils';
import { beijingClock, type LiveRenewal } from '@/lib/vip/renewal';

import { RenewalCountdown } from './renewal-countdown';

/**
 * 「我的」页 VIP 卡里的续费行（整张卡本身就是去 VIP 页的按钮，这里只放文案）：
 * 窗口里预告「周四续费连续 8 天」；畅聊日当天加强；最后 48 小时换成倒计时。
 */
export function VipRenewalRow({ live }: { live: LiveRenewal }) {
  const { offer, chain } = live;
  const urgent = live.phase !== 'open';
  const chatDays = (days: number, prefix = '') => (
    <b className="font-extrabold text-[#9fd3ee]">
      {prefix}
      {days} 天
    </b>
  );
  let main;
  let side;
  if (live.phase === 'vip_day' && chain) {
    main = <>今天续费，{chatDays(chain.days, '连续 ')}免费畅聊</>;
    side = `省 ${formatNumber(offer.saved_credits)} 星尘 ›`;
  } else if (live.phase === 'last48') {
    main = (
      <>
        {live.label}还剩{' '}
        <RenewalCountdown
          endsAtMs={live.endsAtMs}
          format="hms"
          className="text-sm font-extrabold tracking-wide text-[#f6dcb2]"
        />
      </>
    );
    side = <>送 {chatDays(offer.free_chat_days)}畅聊 ›</>;
  } else if (chain && offer.vip_day) {
    const day = beijingClock(offer.vip_day.starts_at);
    main = (
      <>
        {day.md}（{day.weekday}）续费，{chatDays(chain.days, '连续 ')}免费畅聊
      </>
    );
    side = '›';
  } else {
    main = <>现在续费，送 {chatDays(offer.free_chat_days)}免费畅聊</>;
    side = `省 ${formatNumber(offer.saved_credits)} 星尘 ›`;
  }
  return (
    <span
      data-vip-renewal-row={live.phase}
      className={cn(
        'relative mt-3.5 flex items-center justify-between gap-2 rounded-xl border px-3 py-[9px] text-xs text-[#e6cdb0]',
        urgent
          ? 'border-[#f2d4a7]/45 bg-[linear-gradient(90deg,rgba(217,180,138,0.22),rgba(217,180,138,0.08))]'
          : 'border-[#d9b48a]/[0.18] bg-[#d9b48a]/[0.08]'
      )}
    >
      <span className="min-w-0">{main}</span>
      <span
        className={cn(
          'shrink-0 whitespace-nowrap',
          urgent ? 'font-bold text-[#f2d4a7]' : 'font-medium text-[#cdb49a]'
        )}
      >
        {side}
      </span>
    </span>
  );
}
