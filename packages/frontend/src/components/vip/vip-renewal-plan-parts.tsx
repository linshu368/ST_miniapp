import { formatNumber } from '@/lib/utils/payment';
import { beijingClock, usualFreeChatDays, type LiveRenewal } from '@/lib/vip/renewal';

import { RenewalChain } from './renewal-chain';
import { RenewalCountdown } from './renewal-countdown';

/**
 * VIP 页月卡里的续费畅聊框：替换平时的「续费立享 5 天」那一块。
 * 畅聊日当天讲「连续 8 天」怎么来的；畅聊日还没到就预告那天续费能连上；其余只说送几天、平时几天。
 */
export function RenewalFreeChatBox({ live }: { live: LiveRenewal }) {
  const { offer, chain } = live;
  const usual = usualFreeChatDays(offer);
  const weekday = offer.vip_day ? beijingClock(offer.vip_day.starts_at).weekday : '';
  const usualNote = usual ? (
    <span className="text-[11px] text-muted-foreground">平时 {usual} 天</span>
  ) : null;
  let head;
  let body = null;
  if (live.phase === 'vip_day' && chain) {
    head = <b>今天续费，连续 {chain.days} 天免费畅聊</b>;
    body = (
      <>
        <RenewalChain offer={offer} chain={chain} />
        <p className="mt-2 text-[11.5px] leading-relaxed text-muted-foreground">
          {offer.free_chat_days} 天从今天畅聊日结束后开始算，接上下{weekday}畅聊日，中间不断。
        </p>
      </>
    );
  } else if (chain && offer.vip_day) {
    const day = beijingClock(offer.vip_day.starts_at);
    head = (
      <>
        <b>现在续费：{offer.free_chat_days} 天免费畅聊</b>
        {usualNote}
      </>
    );
    body = (
      <>
        <p className="mt-2 text-[11.5px] leading-relaxed text-muted-foreground">
          {day.md}（{day.weekday}）畅聊日里续费，{offer.free_chat_days} 天接在畅聊日后面，连上下
          {day.weekday}，<b className="text-free-zone">连续 {chain.days} 天</b>。
        </p>
        <RenewalChain offer={offer} chain={chain} />
      </>
    );
  } else {
    head = (
      <>
        <b>续费送 {offer.free_chat_days} 天免费畅聊</b>
        {usualNote}
      </>
    );
  }
  return (
    <div
      data-vip-renewal-box={live.phase}
      className="mt-4 rounded-2xl border border-free-zone/30 bg-free-zone/[0.06] p-3"
    >
      <div className="flex items-baseline justify-between gap-2 text-[15px] text-free-zone">
        {head}
      </div>
      {body}
    </div>
  );
}

/** 「九折省 600 星尘 · 还剩 3 天 4 小时」；最后 48 小时改时分秒并加粗 */
export function RenewalCountdownRow({ live }: { live: LiveRenewal }) {
  return (
    <div className="mt-3 flex items-center justify-between rounded-xl border border-primary/20 bg-primary/[0.08] px-3 py-2 text-xs text-foreground">
      <span>
        {live.label}省{' '}
        <b className="font-extrabold text-primary">{formatNumber(live.offer.saved_credits)}</b> 星尘
      </span>
      <span>
        还剩{' '}
        {live.urgent ? (
          <RenewalCountdown
            endsAtMs={live.endsAtMs}
            format="hms"
            className="text-[15px] font-extrabold text-primary"
          />
        ) : (
          <RenewalCountdown endsAtMs={live.endsAtMs} format="dh" />
        )}
      </span>
    </div>
  );
}
