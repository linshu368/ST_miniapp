'use client';

import { useQueryClient } from '@tanstack/react-query';
import { Lock } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { NOVEL_PRICE_CHANGED_ERROR_CODE, type NovelPaywall } from '@miniapp/shared';

import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { HelpButton } from '@/components/ui/help-button';
import { ApiClientError } from '@/lib/api/client';
import { refreshNovelAccess, useNovelUnlock } from '@/lib/api/novels';
import { useWalletBalanceQuery } from '@/lib/api/payment';
import { rechargePath, isInsufficientCreditsError } from '@/lib/recharge-redirect';
import { useTelegramBackButton } from '@/lib/telegram';
import { formatNumber } from '@/lib/utils/payment';
import { useNovelToastStore } from '@/stores/novel-toast-store';

const CONFIRM_MS = 3_000;
const GOLD = 'bg-[linear-gradient(110deg,#e3d5b8,#cdbb95)] text-[#382f20]';

/** 「后面还有 1.9 万字」；字数未知时不报数 */
export function remainingText(chars: number | null | undefined): string {
  if (!chars || chars <= 0) return '解锁后继续阅读';
  if (chars < 10_000) return `后面还有 ${Math.max(100, Math.round(chars / 100) * 100)} 字`;
  return `后面还有 ${(chars / 10_000).toFixed(1).replace(/\.0$/, '')} 万字`;
}

/** 试读正文最后几行渐隐 */
export const TRIAL_FADE =
  '[mask-image:linear-gradient(to_bottom,#000_calc(100%-9em),transparent)] [-webkit-mask-image:linear-gradient(to_bottom,#000_calc(100%-9em),transparent)]';

/** 文末入口：关掉弹窗后留在这里，一个按钮重新打开 */
export function TrialEnd({ onOpen }: { onOpen: () => void }) {
  return (
    <div className="flex flex-col items-center gap-3 py-8 text-xs" data-novel-trial-end>
      <p className="opacity-50">— 试读结束 —</p>
      <button
        type="button"
        onClick={onOpen}
        className={`flex min-h-11 items-center gap-1.5 rounded-full px-6 text-sm font-bold ${GOLD}`}
      >
        <Lock className="size-3.5" aria-hidden />
        继续阅读
      </button>
    </div>
  );
}

function Coupon({ title, sub }: { title: string; sub: string }) {
  return (
    <div className="grid gap-0.5 rounded-2xl border border-dashed border-primary/45 bg-primary/[0.08] px-2 py-3">
      <b className="font-serif text-base text-primary">{title}</b>
      <span className="text-[11px] text-muted-foreground">{sub}</span>
    </div>
  );
}

/** 星尘按钮：余额够 → 点一次进入确认，3 秒内再点才扣；余额不够 → 直接去充值 */
function useUnlockButton(novelId: string, price: number, onUnlocked: () => void) {
  const router = useRouter();
  const client = useQueryClient();
  const notice = useNovelToastStore((s) => s.show);
  const wallet = useWalletBalanceQuery();
  const unlock = useNovelUnlock(novelId);
  const [armed, setArmed] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const balance = wallet.data?.total_credits ?? wallet.data?.credits;
  const short = balance !== undefined && balance < price;
  const returnTo = `/novels/${encodeURIComponent(novelId)}/read`;

  const press = () => {
    if (unlock.isPending) return;
    if (short) {
      router.push(rechargePath({ returnTo, requiredCredits: price }));
      return;
    }
    if (!armed) {
      setArmed(true);
      timer.current = window.setTimeout(() => setArmed(false), CONFIRM_MS);
      return;
    }
    window.clearTimeout(timer.current);
    setArmed(false);
    unlock.mutate(price, {
      onSuccess: () => onUnlocked(),
      onError: (error) => {
        if (isInsufficientCreditsError(error)) {
          router.push(rechargePath({ returnTo, requiredCredits: price }));
        } else if (
          error instanceof ApiClientError &&
          error.code === NOVEL_PRICE_CHANGED_ERROR_CODE
        ) {
          notice(error.message);
          void refreshNovelAccess(client, novelId);
        } else notice('没能解锁，请稍后再试');
      },
    });
  };
  const label = unlock.isPending
    ? '正在解锁…'
    : armed
      ? `再点一次，扣 ${price} 星尘`
      : `${price} 星尘，只解锁这一本`;
  return { press, label, armed, pending: unlock.isPending, balance, short };
}

/** 读到试读结尾的居中礼券弹窗：VIP 为主、星尘为次、「以后再说」压暗；规则收进小问号 */
export function NovelPaywallDialog({
  open,
  novelId,
  paywall,
  remainingChars,
  onClose,
  onUnlocked,
}: {
  open: boolean;
  novelId: string;
  paywall: NovelPaywall;
  remainingChars: number | null;
  onClose: () => void;
  onUnlocked: () => void;
}) {
  const router = useRouter();
  const [help, setHelp] = useState(false);
  const button = useUnlockButton(novelId, paywall.unlock_credits, onUnlocked);
  useTelegramBackButton(open ? onClose : null, 'dialog');
  const returnTo = `/novels/${encodeURIComponent(novelId)}/read`;

  return (
    <Dialog open={open} onOpenChange={(next) => (next ? undefined : onClose())}>
      <DialogContent
        showCloseButton={false}
        data-novel-paywall
        className="w-[calc(100%-2.5rem)] max-w-sm gap-0 rounded-[24px] border-primary/25 bg-card px-5 pb-3 pt-6 text-center"
      >
        <div className="mx-auto flex items-center gap-1 rounded-full border border-primary/40 px-2.5 py-0.5 text-[11px] tracking-wide text-primary">
          <Lock className="size-3" aria-hidden />
          VIP 小说
        </div>
        <DialogTitle className="mt-2.5 font-serif text-[19px] font-bold">
          {remainingText(remainingChars)}
        </DialogTitle>
        <DialogDescription className="sr-only">
          开通 VIP 畅读人气精选全部小说，或用星尘永久解锁这一本
        </DialogDescription>
        <div className="my-4 grid grid-cols-2 gap-2">
          <Coupon title="全本畅读" sub="人气精选全部可读" />
          <Coupon title="免费畅聊" sub="开通即享" />
        </div>
        <button
          type="button"
          onClick={() => router.push(`/vip?returnTo=${encodeURIComponent(returnTo)}`)}
          className={`h-12 w-full rounded-full text-[15px] font-bold active:opacity-90 ${GOLD}`}
        >
          {paywall.vip_expired ? '续费' : '开通'} VIP，人气精选全部畅读
        </button>
        <button
          type="button"
          onClick={button.press}
          disabled={button.pending}
          aria-live="polite"
          className={`mt-2 h-11 w-full rounded-full border border-primary/45 text-sm text-primary transition-colors disabled:opacity-60 ${button.armed ? 'bg-primary/15' : ''}`}
        >
          {button.label}
        </button>
        <div className="mt-1.5 flex items-center justify-center gap-0.5 text-[11px] text-muted-foreground">
          <span>
            {button.balance === undefined
              ? '星尘余额'
              : button.short
                ? `余额 ${formatNumber(button.balance)}，去充值`
                : `余额 ${formatNumber(button.balance)}`}
          </span>
          <HelpButton label="星尘解锁" open={help} onToggle={() => setHelp((v) => !v)} />
        </div>
        {help ? (
          <p className="text-[11px] leading-relaxed text-muted-foreground">
            买下这一本，永久可读；先扣专项星尘
          </p>
        ) : null}
        <button
          type="button"
          onClick={onClose}
          className="mt-1 h-10 w-full text-[13px] text-muted-foreground/70"
        >
          以后再说
        </button>
      </DialogContent>
    </Dialog>
  );
}
