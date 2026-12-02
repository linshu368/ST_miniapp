'use client';

import Link from 'next/link';
import type { LobbySort } from '@miniapp/shared';
import { ArrowRight, Sparkles } from 'lucide-react';

import { recordEngineeringEvent } from '@/lib/perf/grafana';

// 两句轮换，同一屏出现第二张时不像重复的广告位。
const LINES: ReadonlyArray<readonly [string, string]> = [
  ['没找到', '想聊的角色？'],
  ['想要的角色', '还没出现？'],
];

/** 混在大厅卡片流里的许愿入口：点了直达心愿墙并打开许愿。 */
export function LobbyWishCard({ ordinal, sort }: { ordinal: number; sort: LobbySort }) {
  const [first, second] = LINES[ordinal % LINES.length]!;
  return (
    <Link
      href="/wishes?from=characters&compose=1"
      onClick={() => recordEngineeringEvent('lobby.wish_card', { sort })}
      aria-label={`${first}${second}许个愿`}
      className="flex aspect-[3/4] w-full flex-col items-center justify-center gap-3 rounded-[14px] border border-border bg-[linear-gradient(180deg,hsl(var(--card)),hsl(var(--muted)))] text-center transition-opacity duration-150 active:opacity-85 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary motion-reduce:transition-none"
    >
      <span
        aria-hidden="true"
        className="flex size-[46px] items-center justify-center rounded-full border border-primary/40 text-primary"
      >
        <Sparkles className="size-5" strokeWidth={1.5} />
      </span>
      <span className="font-serif text-base font-semibold leading-normal tracking-[0.04em] text-foreground">
        {first}
        <br />
        {second}
      </span>
      <span className="inline-flex min-h-11 items-center gap-1 text-[13px] tracking-[0.06em] text-primary">
        许个愿
        <ArrowRight className="size-3.5" strokeWidth={1.8} aria-hidden />
      </span>
    </Link>
  );
}
