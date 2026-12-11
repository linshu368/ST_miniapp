'use client';

import { useState } from 'react';
import { Check, Loader2 } from 'lucide-react';
import type { BioLinkStatusData } from '@miniapp/shared';

import { SheetDescription, SheetTitle } from '@/components/ui/sheet';
import { cn } from '@/lib/utils';

import { BioTextPreview } from './bio-link-preview';

function VaultProgress({ status, filledDays }: { status: BioLinkStatusData; filledDays: number }) {
  const cap = Math.max(status.cap_credits, status.daily_credits, 1);
  const capDays = Math.max(status.cap_days, 1);
  if (capDays > 6) {
    return (
      <div className="mt-3 h-[7px] overflow-hidden rounded-full bg-border/70 dark:bg-white/[0.08]">
        <div
          className="h-full rounded-full bg-gradient-to-r from-[#e5c390] to-[#f5dbb1]"
          style={{ width: `${Math.min(100, Math.round((status.pending_credits / cap) * 100))}%` }}
        />
      </div>
    );
  }
  return (
    <>
      <div
        className="mt-3 grid gap-1.5"
        style={{ gridTemplateColumns: `repeat(${capDays}, minmax(0, 1fr))` }}
      >
        {Array.from({ length: capDays }, (_, idx) => (
          <div
            key={idx}
            className={cn(
              'h-[7px] rounded-full',
              idx < filledDays
                ? 'bg-gradient-to-r from-[#e5c390] to-[#f5dbb1]'
                : 'bg-border/70 dark:bg-white/[0.08]'
            )}
          />
        ))}
      </div>
      {capDays <= 4 ? (
        <div
          className="mt-1.5 grid text-center text-[11px] tabular-nums text-muted-foreground"
          style={{ gridTemplateColumns: `repeat(${capDays}, minmax(0, 1fr))` }}
        >
          {Array.from({ length: capDays }, (_, idx) => (
            <span
              key={idx}
              className={cn(idx < filledDays && 'font-semibold text-amber-700 dark:text-[#e8c793]')}
            >
              第{idx + 1}天 {status.daily_credits * (idx + 1)}
            </span>
          ))}
        </div>
      ) : null}
    </>
  );
}

function VaultInviteBox({ status }: { status: BioLinkStatusData }) {
  return (
    <div className="mb-3 rounded-[14px] border border-border bg-secondary/40 px-3.5 py-2.5 text-xs text-muted-foreground dark:border-white/[0.06] dark:bg-white/[0.03] dark:text-[#c9bfc7]">
      {status.invite.invited_count > 0 ? (
        <>
          已带来{' '}
          <b className="font-semibold text-mauve dark:text-[#ecd2dc]">
            {status.invite.invited_count} 人
          </b>{' '}
          · 累计畅聊{' '}
          <b className="font-semibold text-mauve dark:text-[#ecd2dc]">
            +{status.invite.free_chat_days} 天
          </b>
        </>
      ) : status.invite_free_chat_days > 0 ? (
        <>
          新人经链接加入{' '}
          <b className="font-semibold text-mauve dark:text-[#ecd2dc]">
            +{status.invite_free_chat_days} 天畅聊
          </b>
          ，首充再 <b className="font-semibold text-mauve dark:text-[#ecd2dc]">+3 天</b>
        </>
      ) : (
        '保持简介链接即可持续攒星尘'
      )}
    </div>
  );
}

/**
 * 已挂上状态的抽屉视图：星尘池进度 + 手动领取清空 + 拉新战绩 + 轻量复制入口。
 */
export function BioLinkVaultPanel({
  status,
  claiming,
  claimFailed,
  onClaim,
  onCopy,
}: {
  status: BioLinkStatusData;
  claiming: boolean;
  claimFailed: boolean;
  onClaim: () => void;
  onCopy: () => void;
}) {
  const [copiedTip, setCopiedTip] = useState(false);
  const pending = status.pending_credits;
  const capDays = Math.max(status.cap_days, 1);
  const filledDays = Math.min(capDays, Math.round(pending / Math.max(status.daily_credits, 1)));
  const full = pending >= status.cap_credits && status.cap_credits > 0;
  const badge = full
    ? '已满 · 停涨中'
    : pending > 0
      ? `已攒 ${filledDays}/${capDays} 天`
      : '今日已领';
  const desc = full
    ? `已达 ${status.cap_credits} 星尘上限，不再增长；领取清空后明日 00:00 继续涨。`
    : pending > 0
      ? `每天 00:00 自动 +${status.daily_credits}，最多攒到 ${status.cap_credits} 星尘，记得回来清空。`
      : `今天已领完，保持简介链接，明日 00:00 再涨 +${status.daily_credits} 星尘。`;

  const handleCopy = () => {
    onCopy();
    setCopiedTip(true);
    window.setTimeout(() => setCopiedTip(false), 1400);
  };

  return (
    <>
      <SheetTitle className="mb-3 flex items-center gap-2 text-[17px] font-bold">
        <span className="grid size-[22px] place-items-center rounded-full bg-mauve/15 text-mauve dark:bg-[#d7b4bf]/[0.18] dark:text-[#ecd2dc]">
          <Check className="size-[13px]" strokeWidth={3} aria-hidden />
        </span>
        简介已挂上
      </SheetTitle>
      <SheetDescription className="sr-only">
        查看简介挂链接星尘池进度、领取星尘或复制文案
      </SheetDescription>

      <div
        data-bio-link-vault
        className="mb-3 rounded-[18px] border border-amber-500/25 bg-gradient-to-b from-amber-500/[0.09] to-card p-4 dark:border-[#d9b48a]/30 dark:from-[#382b20]/80 dark:to-[#221c21]"
      >
        <div className="flex items-baseline justify-between gap-2">
          <p className="flex items-baseline gap-1.5 tabular-nums">
            <span className="text-[34px] font-extrabold leading-none text-amber-700 dark:text-[#f6dcb2]">
              {pending}
            </span>
            <span className="text-[13px] text-muted-foreground">/ {status.cap_credits} 星尘</span>
          </p>
          <span
            className={cn(
              'rounded-full px-2.5 py-0.5 text-[11.5px] font-semibold',
              pending > 0
                ? 'bg-amber-500/15 text-amber-700 dark:bg-[#d9b48a]/15 dark:text-[#f0d7ac]'
                : 'bg-secondary text-muted-foreground dark:bg-white/[0.06] dark:text-[#a79da6]'
            )}
          >
            {badge}
          </span>
        </div>

        <VaultProgress status={status} filledDays={filledDays} />
        <p className="mt-2.5 text-xs leading-relaxed text-muted-foreground dark:text-[#b7acb5]">
          {desc}
        </p>

        <button
          type="button"
          disabled={pending <= 0 || claiming}
          onClick={onClaim}
          className={cn(
            'mt-3 flex h-11 w-full items-center justify-center gap-1.5 rounded-[13px] text-sm font-bold transition-transform active:scale-[0.98]',
            pending > 0
              ? 'bg-gradient-to-b from-[#f0dfbf] to-[#d4b78b] text-[#2b2119] shadow-[0_6px_18px_rgba(212,183,139,0.28)] disabled:opacity-70'
              : 'bg-secondary font-medium text-muted-foreground dark:bg-white/[0.06] dark:text-[#8d838d]'
          )}
        >
          {claiming ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}
          {claiming ? '领取中' : pending > 0 ? `领取 ${pending} 星尘` : '已领取，明日再来'}
        </button>
        {claimFailed ? (
          <p role="alert" className="mt-2 text-center text-xs text-destructive">
            领取未成功，请稍后再试
          </p>
        ) : null}
      </div>

      <VaultInviteBox status={status} />

      <BioTextPreview text={status.bio_text} link={status.link} />
      <div className="mt-1.5 flex items-center justify-between px-0.5">
        <span className="text-[11.5px] text-muted-foreground">文字可以改，链接别动</span>
        <button
          type="button"
          onClick={handleCopy}
          className="min-h-8 rounded-full bg-mauve/15 px-3 text-xs font-semibold text-mauve dark:bg-[#d7b4bf]/15 dark:text-[#ecd2dc]"
        >
          {copiedTip ? '已复制' : '复制文案'}
        </button>
      </div>
    </>
  );
}
