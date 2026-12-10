'use client';

import { useState } from 'react';
import { Check, Link2 } from 'lucide-react';

import { useBioLinkStatusQuery } from '@/lib/api/bio-link';
import { copyAndOpenBioSheet, copyBioText } from '@/lib/bio-link/sheet-store';
import { cn } from '@/lib/utils';

/**
 * 「我的」页签到下面那一行（交互稿 12-10）：没挂 / 已挂上 / 挂过又删了三种样子。
 * 功能关闭、身份不支持或还没读到时整行不出现。
 */
export function BioLinkRow({ enabled }: { enabled: boolean }) {
  const status = useBioLinkStatusQuery({ enabled });
  const [copiedTip, setCopiedTip] = useState(false);
  const data = status.data;
  if (!data?.enabled || !data.link) return null;

  const linked = data.state === 'linked';
  const removed = data.state === 'removed';
  const title = linked
    ? `简介已挂上 · 每月白给 ${data.monthly_credits} 星尘`
    : `每月白给 ${data.monthly_credits} 星尘`;
  const sub = linked
    ? '每天自动到账，不用管'
    : removed
      ? '简介里的链接不见了，挂回去继续领'
      : 'TG 简介挂上链接，自己到账';
  const invited = data.invite.invited_count > 0;
  const gain = invited
    ? `已带来 ${data.invite.invited_count} 人 · 畅聊 +${data.invite.free_chat_days} 天`
    : data.invite_free_chat_days > 0
      ? `每个通过你的链接进入的新人，额外送 ${data.invite_free_chat_days} 天畅聊`
      : null;

  const onClick = () => {
    if (!linked) {
      copyAndOpenBioSheet(data.bio_text);
      return;
    }
    // 已挂上：再点只复制，方便换设备或重新粘贴
    copyBioText(data.bio_text);
    setCopiedTip(true);
    window.setTimeout(() => setCopiedTip(false), 1200);
  };

  return (
    <section
      aria-label="简介挂链接"
      className="relative mx-5 border-t border-border pb-1 pt-3 dark:border-white/[0.07]"
    >
      <div className="flex items-center gap-3">
        <span
          className={cn(
            'grid size-9 shrink-0 place-items-center rounded-xl',
            linked
              ? 'bg-secondary text-muted-foreground dark:bg-white/[0.03] dark:text-[#a79da6]'
              : 'bg-mauve/10 text-mauve dark:bg-[#d7b4bf]/10 dark:text-[#dcc0ca]'
          )}
        >
          {linked ? (
            <Check className="size-5" aria-hidden />
          ) : (
            <Link2 className="size-5" aria-hidden />
          )}
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="text-[13px] font-medium text-foreground dark:text-[#eee7e5]">{title}</h2>
          <p
            className={cn(
              'mt-0.5 text-xs',
              removed
                ? 'text-[#b0703f] dark:text-[#e2b08a]'
                : 'text-muted-foreground dark:text-[#a79da6]'
            )}
          >
            {sub}
          </p>
          {gain ? (
            <p
              className={cn(
                'mt-px text-[11.5px]',
                invited
                  ? 'text-mauve dark:text-[#dcc0ca]'
                  : 'text-muted-foreground dark:text-[#8d838d]'
              )}
            >
              {gain}
            </p>
          ) : null}
        </div>
        <button
          type="button"
          onClick={onClick}
          className={cn(
            'min-h-11 shrink-0 rounded-full px-4 text-xs font-medium transition-transform active:scale-[0.96]',
            linked
              ? 'bg-secondary text-muted-foreground dark:bg-white/[0.04] dark:text-[#a79da6]'
              : 'bg-mauve/15 text-mauve hover:bg-mauve/25 dark:bg-[#d7b4bf]/15 dark:text-[#ecd2dc] dark:hover:bg-[#d7b4bf]/25'
          )}
        >
          {linked ? (copiedTip ? '已复制' : '已挂上') : '一键复制'}
        </button>
      </div>
    </section>
  );
}
