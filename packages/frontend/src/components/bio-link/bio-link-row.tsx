'use client';

import { Check, Link2, Loader2, Sparkles } from 'lucide-react';
import type { BioLinkStatusData } from '@miniapp/shared';

import { useBioLinkClaimMutation, useBioLinkStatusQuery } from '@/lib/api/bio-link';
import { copyAndOpenBioSheet, openBioDetailSheet } from '@/lib/bio-link/sheet-store';
import { cn } from '@/lib/utils';

interface RowPresentation {
  title: string;
  pill: string | null;
  pillTone: 'gold' | 'full' | 'warn';
  sub: string;
  subTone: 'default' | 'gold' | 'warn';
  btn: string;
  btnTone: 'default' | 'gold' | 'muted';
  icon: 'link' | 'check' | 'spark';
  iconTone: 'default' | 'done' | 'gold';
}

function presentRow(data: BioLinkStatusData): RowPresentation {
  const pending = data.pending_credits;
  const full = pending >= data.cap_credits && data.cap_credits > 0;
  if (data.state === 'linked') {
    if (pending > 0) {
      return {
        title: '挂简介领星尘',
        pill: full ? '已满' : `${pending}/${data.cap_credits}`,
        pillTone: full ? 'full' : 'gold',
        sub: full ? `已满 ${data.cap_credits} 星尘` : `待领取 ${pending} 星尘`,
        subTone: full ? 'gold' : 'default',
        btn: `领取 ${pending}`,
        btnTone: full ? 'gold' : 'default',
        icon: 'spark',
        iconTone: full ? 'gold' : 'default',
      };
    }
    const sub =
      data.invite.invited_count > 0
        ? `明日 00:00 +${data.daily_credits} · 已邀 ${data.invite.invited_count} 人`
        : `明日 00:00 +${data.daily_credits}`;
    return {
      title: '简介已挂上',
      pill: null,
      pillTone: 'gold',
      sub,
      subTone: 'default',
      btn: '已领取',
      btnTone: 'muted',
      icon: 'check',
      iconTone: 'done',
    };
  }
  if (data.state === 'removed') {
    return {
      title: '简介已断开',
      pill: pending > 0 ? '暂停' : null,
      pillTone: 'warn',
      sub: pending > 0 ? `链接不见了 · 待领 ${pending}` : '链接不见了，挂回继续领',
      subTone: 'warn',
      btn: '挂回去',
      btnTone: 'default',
      icon: 'link',
      iconTone: 'default',
    };
  }
  return {
    title: '挂简介领星尘',
    pill: null,
    pillTone: 'gold',
    sub: `每月最高 ${data.monthly_credits} 星尘`,
    subTone: 'default',
    btn: '去挂上',
    btnTone: 'default',
    icon: 'link',
    iconTone: 'default',
  };
}

/**
 * 「我的」页签到下面那一行（v2 极简 2 行）：
 * - 第一页不堆规则说明，点左侧整行打开详情抽屉看规则/星尘池/教程；
 * - 已挂且有待领星尘时，右侧按钮直接点击领取清空；领前刚删链则切进抽屉提示挂回。
 */
export function BioLinkRow({ enabled }: { enabled: boolean }) {
  const status = useBioLinkStatusQuery({ enabled });
  const claim = useBioLinkClaimMutation();
  const data = status.data;
  if (!data?.enabled || !data.link) return null;

  const view = presentRow(data);
  const canClaimNow = data.state === 'linked' && data.pending_credits > 0;

  const onAction = () => {
    if (canClaimNow) {
      if (claim.isPending) return;
      claim.mutate(undefined, {
        onSuccess: (next) => {
          // 领前发现简介被删：打开抽屉告知已攒余额暂停，引导挂回。
          if (next.state !== 'linked') openBioDetailSheet();
        },
      });
      return;
    }
    if (data.state === 'linked') {
      openBioDetailSheet();
      return;
    }
    copyAndOpenBioSheet(data.bio_text);
  };

  return (
    <section
      aria-label="简介挂链接"
      data-bio-link-row={data.state}
      className="relative mx-5 border-t border-border pb-1 pt-3 dark:border-white/[0.07]"
    >
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={openBioDetailSheet}
          className="flex min-w-0 flex-1 items-center gap-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-xl"
        >
          <span
            className={cn(
              'grid size-9 shrink-0 place-items-center rounded-xl',
              view.iconTone === 'done'
                ? 'bg-secondary text-muted-foreground dark:bg-white/[0.03] dark:text-[#a79da6]'
                : view.iconTone === 'gold'
                  ? 'bg-amber-500/15 text-amber-600 dark:bg-[#d9b48a]/15 dark:text-[#e8c793]'
                  : 'bg-mauve/10 text-mauve dark:bg-[#d7b4bf]/10 dark:text-[#dcc0ca]'
            )}
          >
            {view.icon === 'check' ? (
              <Check className="size-5" aria-hidden />
            ) : view.icon === 'spark' ? (
              <Sparkles className="size-5" aria-hidden />
            ) : (
              <Link2 className="size-5" aria-hidden />
            )}
          </span>
          <div className="min-w-0 flex-1">
            <h2 className="flex items-center gap-1.5 text-[13px] font-medium text-foreground dark:text-[#eee7e5]">
              <span className="truncate">{view.title}</span>
              {view.pill ? (
                <span
                  className={cn(
                    'shrink-0 rounded-full px-1.5 py-px text-[10px] font-semibold tabular-nums',
                    view.pillTone === 'full'
                      ? 'bg-amber-500/20 text-amber-700 dark:bg-[#d9b48a]/25 dark:text-[#f6dcb2]'
                      : view.pillTone === 'warn'
                        ? 'bg-[#e2b08a]/20 text-[#b0703f] dark:bg-[#e2b08a]/20 dark:text-[#ecc7a8]'
                        : 'bg-amber-500/15 text-amber-700 dark:bg-[#d9b48a]/15 dark:text-[#e8c793]'
                  )}
                >
                  {view.pill}
                </span>
              ) : null}
            </h2>
            <p
              className={cn(
                'mt-0.5 truncate text-xs',
                view.subTone === 'warn'
                  ? 'text-[#b0703f] dark:text-[#e2b08a]'
                  : view.subTone === 'gold'
                    ? 'text-amber-700 dark:text-[#e8c793]'
                    : 'text-muted-foreground dark:text-[#a79da6]'
              )}
            >
              {view.sub}
            </p>
          </div>
        </button>
        <button
          type="button"
          disabled={canClaimNow && claim.isPending}
          onClick={onAction}
          className={cn(
            'inline-flex min-h-11 shrink-0 items-center justify-center gap-1 rounded-full px-4 text-xs font-medium tabular-nums transition-transform active:scale-[0.96] disabled:opacity-70',
            view.btnTone === 'gold'
              ? 'bg-gradient-to-b from-[#f0dfbf] to-[#d4b78b] font-bold text-[#2b2119] shadow-[0_4px_14px_rgba(212,183,139,0.28)]'
              : view.btnTone === 'muted'
                ? 'bg-secondary text-muted-foreground dark:bg-white/[0.04] dark:text-[#a79da6]'
                : 'bg-mauve/15 text-mauve hover:bg-mauve/25 dark:bg-[#d7b4bf]/15 dark:text-[#ecd2dc] dark:hover:bg-[#d7b4bf]/25'
          )}
        >
          {canClaimNow && claim.isPending ? (
            <Loader2 className="size-3.5 animate-spin" aria-hidden />
          ) : null}
          {canClaimNow && claim.isPending ? '领取中' : view.btn}
        </button>
      </div>
      {claim.isError ? (
        <p role="alert" className="mt-1.5 pl-12 text-xs text-destructive">
          领取未成功，请稍后再试
        </p>
      ) : null}
    </section>
  );
}
