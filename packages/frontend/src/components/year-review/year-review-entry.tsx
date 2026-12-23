'use client';

import { ChevronRight } from 'lucide-react';

import { useEntryNotificationDigestQuery } from '@/lib/api/notifications';
import { STAR_PATH } from '@/lib/year-review/manifest';
import { setYearReviewOpen } from '@/lib/year-review/open-store';

/** 「我的」页的重看入口；活动期内、有数字的人才有。固定夜色，不跟随昼夜。 */
export function YearReviewEntry() {
  const entry = useEntryNotificationDigestQuery(false).data?.year_review;
  if (!entry?.stats) return null;
  return (
    <button
      type="button"
      aria-label="2026 年终回顾"
      onClick={() => setYearReviewOpen(true)}
      className="relative mt-4 flex min-h-16 w-full items-center justify-center gap-2.5 overflow-hidden rounded-[20px] bg-[linear-gradient(100deg,#140c22,#2a1838_55%,#171024)] font-serif text-[17px] tracking-[0.18em] text-[#f0d9b0] transition-opacity active:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <span>2026 年</span>
      <svg viewBox="-10 -10 20 20" className="size-3.5" fill="#ffd994" aria-hidden>
        <path d={STAR_PATH} />
      </svg>
      <span>终</span>
      <ChevronRight className="absolute right-4 size-4 opacity-60" aria-hidden />
    </button>
  );
}
