'use client';

import type { ReactNode } from 'react';
import { Copy, Send } from 'lucide-react';
import type { GrowthPrompt, VipRenewalGrowthPrompt } from '@miniapp/shared';

/** 续费弹窗有自己的卡（vip-renewal-card），这里只管进群 / VIP / 简介挂链接 */
type CardPrompt = Exclude<GrowthPrompt, VipRenewalGrowthPrompt>;

import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { cn } from '@/lib/utils';
import { formatNumber, formatYuanShort } from '@/lib/utils/payment';

interface CardContent {
  eyebrow: string;
  /** 礼券上最醒目的数字 */
  amount: string;
  unit: string;
  /** chat = 畅聊冰蓝（进群送畅聊）；gold = 星尘金（VIP 送星尘） */
  tone: 'chat' | 'gold';
  title: string;
  sub: string;
  chips: ReactNode[];
  cta: ReactNode;
}

/** 进群送畅聊：体验刚结束那次直说「畅聊已结束、进群再送」，13 轮那次强调接在体验之后 */
const COMMUNITY_COPY = {
  rounds: {
    eyebrow: '官方社群福利',
    title: '进官方社群就送',
    sub: '体验结束后自动顺延，一天不少',
  },
  trial_ended: {
    eyebrow: '免费畅聊已结束',
    title: '加入官方群，再送',
    sub: '一键进群，马上接着免费聊',
  },
} as const;

function contentFor(prompt: CardPrompt): CardContent {
  if (prompt.kind === 'bio_link') {
    const daily = prompt.daily_credits ?? 30;
    return {
      eyebrow: 'TG 简介福利',
      amount: formatNumber(prompt.monthly_credits),
      unit: '星尘 / 月',
      tone: 'gold',
      title: '简介挂上秘境',
      sub:
        prompt.invite_free_chat_days > 0
          ? `每日 +${daily} 星尘 · 邀人送畅聊`
          : `每日 +${daily} 星尘`,
      chips: [],
      cta: (
        <>
          <Copy className="mr-2 size-[18px]" aria-hidden />
          一键复制
        </>
      ),
    };
  }
  if (prompt.kind === 'community') {
    // 前后端部署间隙旧后端还没有 reward_days / context
    const copy = COMMUNITY_COPY[prompt.context ?? 'rounds'];
    return {
      ...copy,
      amount: String(prompt.reward_days ?? 3),
      unit: '天 · 免费畅聊',
      tone: 'chat',
      chips: [],
      cta: (
        <>
          <Send className="mr-2 size-[18px]" aria-hidden />
          立即进群领取
        </>
      ),
    };
  }
  const perDay = (prompt.price_cents / 100 / prompt.duration_days).toFixed(2);
  const monthMax = prompt.bonus_credits + prompt.checkin_daily_credits * prompt.duration_days;
  return {
    eyebrow: 'VIP 月卡',
    amount: formatNumber(prompt.bonus_credits),
    unit: '星尘',
    tone: 'gold',
    title: '开通立得',
    sub: `${prompt.duration_days} 天会员 · 平均每天 ¥${perDay}`,
    chips: [
      <>
        每天签到 <b>{formatNumber(prompt.checkin_daily_credits)}</b> 星尘
      </>,
      <>
        天天签到，{prompt.duration_days} 天最多 <b>{formatNumber(monthMax)}</b> 星尘
      </>,
    ],
    cta: (
      <>
        立即开通
        <span className="ml-1.5 text-[13px] font-semibold opacity-75">
          ¥{formatYuanShort(prompt.price_cents)}
        </span>
      </>
    ),
  };
}

/**
 * 居中礼券（对比稿 B）：奖励数字最醒目，主按钮金色带光泽，「以后再说」压暗。
 * 进群送畅聊的数字用畅聊冰蓝（12-02 对比稿 B），和畅聊栏目、VIP 弹窗的畅聊券同色。
 * 不显示与用户无关的轮数；遮罩不用模糊，动效只有缩放与透明度。
 */
export function GrowthPromptCard({
  prompt,
  fallbackHandle,
  onAccept,
  onDismiss,
}: {
  prompt: CardPrompt;
  /** 打不开 Telegram 链接时提示手动搜索的账号 */
  fallbackHandle: string | null;
  onAccept: () => void;
  onDismiss: () => void;
}) {
  const content = contentFor(prompt);
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onDismiss())}>
      <DialogContent
        showCloseButton={false}
        data-growth-prompt={prompt.kind}
        onOpenAutoFocus={(event) => event.preventDefault()}
        className="dark w-[calc(100%-56px)] max-w-[340px] gap-0 rounded-[26px] border border-[#d9b48a]/40 bg-[linear-gradient(180deg,#33281f,#261f25_42%)] px-[22px] pb-3 pt-[26px] text-center shadow-[0_24px_60px_rgba(0,0,0,0.55),0_0_60px_rgba(217,165,105,0.12)] sm:rounded-[26px]"
      >
        <p className="text-xs text-[#a5959e]">{content.eyebrow}</p>
        <p className="mt-3 flex items-baseline justify-center gap-1.5">
          <span
            className={cn(
              'bg-clip-text text-[64px] font-extrabold leading-none tracking-tight text-transparent tabular-nums',
              content.tone === 'chat'
                ? 'bg-gradient-to-b from-[#d4f0fe] via-free-zone to-[#3d9fd0]'
                : 'bg-gradient-to-b from-[#f6dcb2] via-[#d9b48a] to-[#b8875a]'
            )}
          >
            {content.amount}
          </span>
          <span
            className={cn(
              'text-base font-semibold',
              content.tone === 'chat' ? 'text-free-zone' : 'text-[#d9b48a]'
            )}
          >
            {content.unit}
          </span>
        </p>
        <DialogTitle className="mt-2 text-[19px] font-bold text-[#ece3e7]">
          {content.title}
        </DialogTitle>
        <DialogDescription className="mt-1.5 text-[13px] text-[#a5959e]">
          {content.sub}
        </DialogDescription>
        <div
          aria-hidden
          className="relative -mx-[22px] mb-[18px] mt-[18px] border-t-[1.5px] border-dashed border-[#d9b48a]/30 before:absolute before:-left-[11px] before:-top-[10px] before:size-5 before:rounded-full before:bg-[var(--scrim-notch)] before:content-[''] after:absolute after:-right-[11px] after:-top-[10px] after:size-5 after:rounded-full after:bg-[var(--scrim-notch)] after:content-['']"
        />
        {content.chips.length > 0 ? (
          <ul className="mb-[18px] flex flex-wrap justify-center gap-1.5">
            {content.chips.map((chip, index) => (
              <li
                key={index}
                className="rounded-full border border-white/10 bg-white/[0.05] px-2.5 py-1 text-xs text-[#ece3e7] [&_b]:font-semibold [&_b]:text-[#d9b48a]"
              >
                {chip}
              </li>
            ))}
          </ul>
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
          {content.cta}
        </button>
        {fallbackHandle ? (
          <p role="status" className="mt-3 text-xs leading-5 text-[#a5959e]">
            没能打开社群，请在 Telegram 搜索{' '}
            <strong className="text-[#ece3e7]">{fallbackHandle}</strong>
          </p>
        ) : null}
        <button
          type="button"
          onClick={onDismiss}
          className="mx-auto mt-1 block min-h-11 px-5 text-[13px] text-[#7d7178] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          以后再说
        </button>
      </DialogContent>
    </Dialog>
  );
}
