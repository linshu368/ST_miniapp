'use client';

import { Loader2 } from 'lucide-react';
import type { CharacterSummary } from '@miniapp/shared';
import { usePublicCreatorContinuations } from '@/lib/api/continuations';
import { useFeature } from '@/lib/policy/use-feature';
import { cn } from '@/lib/utils';
import { ContinuationTile } from './character-continuations-row';

export type CreatorSpaceTab = 'cards' | 'continuations';

/** 作者空间标题行：作者分享过续章才分成「角色卡 / 续章」两栏，否则还是原来的「公开角色卡」。 */
export function CreatorSpaceTabs({
  creatorId,
  tab,
  onChange,
}: {
  creatorId: string;
  tab: CreatorSpaceTab;
  onChange: (tab: CreatorSpaceTab) => void;
}) {
  const feature = useFeature('chat.continuation_share');
  const list = usePublicCreatorContinuations(creatorId, feature.enabled);
  const has = Boolean(list.data?.pages[0]?.continuations.length);
  if (!has) {
    return <h2 className="mb-3 border-t border-border/60 pt-4 text-sm font-medium">公开角色卡</h2>;
  }
  return (
    <div role="tablist" className="mb-3 flex gap-4 border-t border-border/60 pt-3">
      {(
        [
          ['cards', '角色卡'],
          ['continuations', '续章'],
        ] as const
      ).map(([key, label]) => (
        <button
          key={key}
          type="button"
          role="tab"
          aria-selected={tab === key}
          onClick={() => onChange(key)}
          className={cn(
            'min-h-10 border-b-2 text-sm',
            tab === key
              ? 'border-primary font-medium text-foreground'
              : 'border-transparent text-muted-foreground'
          )}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

/** 作者空间「续章」一栏：和角色卡一样点开详情。 */
export function CreatorContinuations({
  creatorId,
  onOpen,
}: {
  creatorId: string;
  onOpen: (item: CharacterSummary) => void;
}) {
  const list = usePublicCreatorContinuations(creatorId, true);
  const items = list.data?.pages.flatMap((page) => page.continuations) ?? [];
  return (
    <>
      <div className="grid grid-cols-3 gap-x-2.5 gap-y-4">
        {items.map((item) => (
          <ContinuationTile
            key={item.id}
            item={item}
            className="w-auto"
            onOpen={() => onOpen(item)}
          />
        ))}
      </div>
      {list.hasNextPage ? (
        <button
          type="button"
          disabled={list.isFetchingNextPage}
          onClick={() => void list.fetchNextPage()}
          className="mx-auto mt-4 flex min-h-11 items-center gap-2 px-5 text-sm text-primary"
        >
          {list.isFetchingNextPage ? <Loader2 className="size-4 animate-spin" /> : null}
          查看更多续章
        </button>
      ) : null}
    </>
  );
}
