'use client';

import { Users } from 'lucide-react';
import type { CreatorAnalyticsCard } from '@miniapp/shared';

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
