'use client';

import { memo } from 'react';
import type { CharacterSummary } from '@miniapp/shared';

import { cn } from '@/lib/utils';
import { CharacterCoverImage } from './character-cover-image';
import { LobbyLikeButton } from './lobby-like-button';

const LIST_CLASS =
  'mx-auto grid w-full max-w-screen-xl grid-cols-1 gap-2.5 px-3 pb-10 pt-3 sm:grid-cols-2 sm:gap-4 sm:px-6 lg:px-8 xl:grid-cols-3';

/** 「大世界」分区：玩之前要先知道是个什么世界，所以一行一张、带简介。 */
export function LobbyWorldList({
  characters,
  experiencedIds,
  eagerImageCount,
  highPriorityImageCount,
  onSelect,
  onImageSettled,
  pendingCount,
  className,
}: {
  characters: readonly CharacterSummary[];
  experiencedIds: ReadonlySet<string>;
  eagerImageCount: number;
  highPriorityImageCount: number;
  onSelect: (id: string) => void;
  onImageSettled: (id: string, outcome: 'loaded' | 'error') => void;
  /** 已经翻到、内容还在路上的张数 */
  pendingCount: number;
  className?: string;
}) {
  return (
    <div className={cn(LIST_CLASS, className)}>
      {characters.map((character, index) => (
        <LobbyWorldCard
          key={character.id}
          character={character}
          experienced={experiencedIds.has(character.id)}
          eager={index < eagerImageCount}
          priority={index < highPriorityImageCount}
          onSelect={onSelect}
          onImageSettled={onImageSettled}
        />
      ))}
      <PendingWorlds count={pendingCount} />
    </div>
  );
}

/**
 * 大世界卡的名字多半是一整句话（中位 40 多字），简介反而短：名字给两行、简介给三行，
 * 标签和点赞固定在最底下，长短不一时整列也是齐的。高度用下限，系统字号调大时跟着长高。
 */
const LobbyWorldCard = memo(function LobbyWorldCard({
  character,
  experienced,
  eager,
  priority,
  onSelect,
  onImageSettled,
}: {
  character: CharacterSummary;
  experienced: boolean;
  eager: boolean;
  priority: boolean;
  onSelect: (id: string) => void;
  onImageSettled: (id: string, outcome: 'loaded' | 'error') => void;
}) {
  const tags = character.personality_tags.filter(Boolean).join(' · ');
  return (
    <article
      data-lobby-character-id={character.id}
      className="relative overflow-hidden rounded-[16px] bg-card shadow-[inset_0_0_0_1px_hsl(var(--border)/0.7)]"
    >
      <button
        type="button"
        onClick={() => onSelect(character.id)}
        aria-label={`查看 ${character.name} 的详情`}
        className="flex min-h-[156px] w-full text-left active:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary"
      >
        <span className="relative w-[117px] shrink-0 self-stretch overflow-hidden rounded-l-[16px] max-[359px]:w-[100px]">
          <CharacterCoverImage
            characterId={character.id}
            name={character.name}
            avatarUrl={character.avatar_url}
            eager={eager}
            priority={priority}
            onImageSettled={onImageSettled}
          />
          {experienced ? (
            <span className="pointer-events-none absolute left-2 top-2 rounded-full border border-white/15 bg-[rgb(14_10_13/0.55)] px-2 py-1 text-[10.5px] leading-none tracking-[0.14em] text-white/85">
              聊过
            </span>
          ) : null}
        </span>
        <span className="flex min-w-0 flex-1 flex-col px-3.5 pb-3.5 pt-[11px]">
          <span className="line-clamp-2 break-words font-serif text-base font-semibold leading-[22px] tracking-[0.02em] text-foreground">
            {character.name}
          </span>
          <span className="mt-1.5 line-clamp-3 break-words text-[13px] leading-[19px] text-muted-foreground">
            {character.description}
          </span>
          <span className="mt-auto min-w-0 pr-12 pt-2">
            <span className="block min-h-4 truncate text-xs leading-4 tracking-[0.03em] text-primary/85">
              {tags}
            </span>
          </span>
        </span>
      </button>
      <LobbyLikeButton characterId={character.id} name={character.name} onCover={false} />
    </article>
  );
});

export function LobbyWorldListSkeleton({ className }: { className?: string }) {
  return (
    <div className={cn(LIST_CLASS, className)} aria-label="加载中">
      <PendingWorlds count={4} />
    </div>
  );
}

function PendingWorlds({ count }: { count: number }) {
  return Array.from({ length: count }, (_, i) => (
    <div
      key={i}
      data-lobby-pending
      aria-hidden
      className="h-[156px] w-full animate-breath rounded-[16px] bg-card"
    />
  ));
}
