'use client';

import { Fragment, useMemo } from 'react';
import type { CharacterSummary, LobbySort } from '@miniapp/shared';

import { cn } from '@/lib/utils';
import { lobbyWishSlots } from '@/lib/lobby-wish-slots';

import { LobbyPosterCard } from './lobby-poster-card';
import { LobbyWishCard } from './lobby-wish-card';

interface LobbyGridProps {
  characters: readonly CharacterSummary[];
  experiencedIds: ReadonlySet<string>;
  eagerImageCount: number;
  highPriorityImageCount: number;
  wishSeed: number;
  sort: LobbySort;
  onSelect: (id: string) => void;
  onImageSettled: (id: string, outcome: 'loaded' | 'error') => void;
  /** 已经翻到、内容还在路上的张数：先占住位置，到了原地换成卡片 */
  pendingCount: number;
  className?: string;
}

/** 大厅卡片网格；许愿卡按 lobbyWishSlots 不定期插在角色卡之间，不占用角色卡的图片预算。 */
export function LobbyGrid({
  characters,
  experiencedIds,
  eagerImageCount,
  highPriorityImageCount,
  wishSeed,
  sort,
  onSelect,
  onImageSettled,
  pendingCount,
  className,
}: LobbyGridProps) {
  const slots = useMemo(
    () => lobbyWishSlots(wishSeed, characters.length),
    [wishSeed, characters.length]
  );
  let wishOrdinal = 0;
  // auto-fill：宽屏上卡片不满一行时保持正常大小，不被拉宽。
  return (
    <div
      className={cn(
        'mx-auto grid w-full max-w-screen-xl grid-cols-2 gap-2.5 px-3 pb-10 pt-3 sm:grid-cols-[repeat(auto-fill,minmax(10.5rem,1fr))] sm:gap-4 sm:px-6 lg:grid-cols-[repeat(auto-fill,minmax(12rem,1fr))] lg:px-8',
        className
      )}
    >
      {characters.map((c, index) => (
        <Fragment key={c.id}>
          {slots.has(index) ? <LobbyWishCard ordinal={wishOrdinal++} sort={sort} /> : null}
          <LobbyPosterCard
            character={c}
            experienced={experiencedIds.has(c.id)}
            eager={index < eagerImageCount}
            priority={index < highPriorityImageCount}
            onImageSettled={onImageSettled}
            onSelect={onSelect}
          />
        </Fragment>
      ))}
      <PendingCards count={pendingCount} />
    </div>
  );
}

/** 大厅首次加载时的占位：两列四张呼吸卡。 */
export function LobbyGridSkeleton({ className }: { className?: string }) {
  return (
    <div
      className={cn(
        'mx-auto grid w-full max-w-screen-xl grid-cols-2 gap-2.5 px-3 py-6 sm:px-6 lg:px-8',
        className
      )}
      aria-label="加载中"
    >
      <PendingCards count={4} />
    </div>
  );
}

function PendingCards({ count }: { count: number }) {
  return Array.from({ length: count }, (_, i) => (
    <div
      key={i}
      data-lobby-pending
      aria-hidden
      className="aspect-[3/4] w-full animate-breath rounded-[14px] bg-card"
    />
  ));
}
