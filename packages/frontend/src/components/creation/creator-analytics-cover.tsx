'use client';

import { Users } from 'lucide-react';
import type { CreatorAnalyticsCard, CreatorAnalyticsReward } from '@miniapp/shared';

import { supabasePublicImageUrl } from '@/lib/supabase-image';
import { cn } from '@/lib/utils';

const ANALYTICS_DATE_FORMAT = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai',
  month: 'numeric',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});

export function formatAnalyticsDate(value: string): string {
  return ANALYTICS_DATE_FORMAT.format(new Date(value));
}

export function renderAnalyticsCardCover(card: CreatorAnalyticsCard, className: string) {
  return card.cover_url ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={supabasePublicImageUrl(card.cover_url, { width: 120, height: 120, quality: 72 })}
      alt=""
      loading="lazy"
      decoding="async"
      className={cn('shrink-0 rounded-lg bg-secondary object-cover', className)}
    />
  ) : (
    <span
      aria-hidden
      className={cn(
        'grid shrink-0 place-items-center rounded-lg bg-secondary text-muted-foreground',
        className
      )}
    >
      <Users className="size-5" />
    </span>
  );
}

const REWARD_LABELS: Record<CreatorAnalyticsReward['kind'], string> = {
  credit: '使用奖励',
  reversal: '奖励调整',
  bounty: '心愿悬赏',
  share: '续章奖励',
  share_reversal: '续章奖励调整',
};

export function renderAnalyticsRewardRows(rows: CreatorAnalyticsReward[]) {
  return rows.map((reward) => (
    <div
      key={reward.id}
      className="flex min-h-[68px] items-center justify-between gap-3 border-b border-border/40 py-3 last:border-0"
    >
      <div className="min-w-0">
        <p className="truncate text-[13px] text-foreground">{reward.name}</p>
        <p className="mt-1 text-[11px] text-muted-foreground">
          {formatAnalyticsDate(reward.occurred_at)} · {REWARD_LABELS[reward.kind]}
        </p>
      </div>
      <span
        className={cn(
          'shrink-0 text-base font-medium tabular-nums',
          reward.amount > 0 ? 'text-primary' : 'text-muted-foreground'
        )}
      >
        {reward.amount > 0 ? '+' : '−'}
        {Math.abs(reward.amount).toLocaleString('zh-CN', { maximumFractionDigits: 1 })}
      </span>
    </div>
  ));
}
