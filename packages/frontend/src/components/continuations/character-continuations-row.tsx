'use client';

import { useState } from 'react';
import { ChevronRight, LoaderCircle } from 'lucide-react';
import type { CharacterSummary } from '@miniapp/shared';
import { lobbyImageUrl } from '@/components/characters/character-cover-image';
import { NovelSheet } from '@/components/novels/novel-sheet';
import { useCharacterContinuationsQuery } from '@/lib/api/continuations';
import { characterRoomGradient } from '@/lib/utils/character-hue';
import { cn } from '@/lib/utils';

/** 续章在列表里的小卡：封面带「续章」角标，下面一行分享者 · 第几轮。 */
export function ContinuationTile({
  item,
  onOpen,
  className,
}: {
  item: CharacterSummary;
  onOpen: (id: string) => void;
  className?: string;
}) {
  return (
    <button
      type="button"
      onClick={() => onOpen(item.id)}
      className={cn('w-[112px] shrink-0 text-left', className)}
    >
      <div
        className="relative aspect-[3/4] overflow-hidden rounded-xl ring-1 ring-border/60"
        style={{ background: characterRoomGradient(item.id) }}
      >
        {item.avatar_url ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={lobbyImageUrl(item.avatar_url)}
            alt=""
            loading="lazy"
            className="size-full object-cover object-top"
          />
        ) : null}
        <span className="absolute left-1.5 top-1.5 rounded-md bg-primary/90 px-1.5 py-0.5 text-[10px] font-semibold text-primary-foreground">
          续章
        </span>
        <span className="absolute inset-x-0 bottom-0 line-clamp-2 bg-gradient-to-t from-black/75 to-transparent px-2 pb-1.5 pt-5 text-[12px] font-semibold leading-4 text-white">
          {item.name}
        </span>
      </div>
      <p className="mt-1.5 truncate text-[11px] text-muted-foreground">
        {item.author_name}
        {item.continuation ? ` · ${item.continuation.story_turns} 轮` : ''}
      </p>
    </button>
  );
}

/** 原卡详情里的「玩家的续章 · N」：没有就不出现；「全部」里能切最热 / 最新。 */
export function CharacterContinuationsRow({
  characterId,
  enabled,
  onOpen,
}: {
  characterId: string;
  enabled: boolean;
  onOpen: (id: string) => void;
}) {
  const hot = useCharacterContinuationsQuery(characterId, 'hot', enabled);
  const [listOpen, setListOpen] = useState(false);
  const first = hot.data?.pages[0];
  if (!first || first.total === 0) return null;
  return (
    <section className="mb-5 rounded-2xl bg-primary/[0.06] p-3 ring-1 ring-inset ring-primary/15">
      <div className="mb-2 flex items-center justify-between">
        <h3 className="text-[12px] font-medium text-foreground">玩家的续章 · {first.total}</h3>
        <button
          type="button"
          onClick={() => setListOpen(true)}
          className="-mr-1 flex min-h-9 items-center px-1 text-[12px] text-primary"
        >
          全部
          <ChevronRight className="size-3.5" />
        </button>
      </div>
      <div className="-mx-3 flex gap-2.5 overflow-x-auto px-3 pb-1 [scrollbar-width:none]">
        {first.continuations.map((item) => (
          <ContinuationTile key={item.id} item={item} onOpen={onOpen} />
        ))}
      </div>
      <ContinuationListSheet
        characterId={characterId}
        open={listOpen}
        onClose={() => setListOpen(false)}
        onOpen={(id) => {
          setListOpen(false);
          onOpen(id);
        }}
      />
    </section>
  );
}

function ContinuationListSheet({
  characterId,
  open,
  onClose,
  onOpen,
}: {
  characterId: string;
  open: boolean;
  onClose: () => void;
  onOpen: (id: string) => void;
}) {
  const [sort, setSort] = useState<'hot' | 'new'>('hot');
  const list = useCharacterContinuationsQuery(characterId, sort, open);
  const items = list.data?.pages.flatMap((page) => page.continuations) ?? [];
  return (
    <NovelSheet open={open} onClose={onClose} label="玩家的续章">
      <h2 className="pb-2 pt-1 text-center text-[15px] font-semibold">玩家的续章</h2>
      <div className="mb-3 flex gap-1" role="radiogroup">
        {(
          [
            ['hot', '最热'],
            ['new', '最新'],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="radio"
            aria-checked={sort === key}
            onClick={() => setSort(key)}
            className={cn(
              'min-h-9 rounded-full px-3.5 text-[13px]',
              sort === key ? 'bg-foreground text-background' : 'text-muted-foreground'
            )}
          >
            {label}
          </button>
        ))}
      </div>
      {list.isPending ? (
        <div className="flex justify-center py-10">
          <LoaderCircle className="size-5 animate-spin text-muted-foreground" />
        </div>
      ) : (
        <div className="grid grid-cols-3 gap-x-2.5 gap-y-4">
          {items.map((item) => (
            <ContinuationTile key={item.id} item={item} onOpen={onOpen} className="w-auto" />
          ))}
        </div>
      )}
      {list.hasNextPage ? (
        <button
          type="button"
          disabled={list.isFetchingNextPage}
          onClick={() => void list.fetchNextPage()}
          className="mx-auto mt-4 block min-h-11 px-4 text-[13px] text-muted-foreground"
        >
          {list.isFetchingNextPage ? '加载中' : '加载更多'}
        </button>
      ) : null}
    </NovelSheet>
  );
}
