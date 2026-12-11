'use client';

import type React from 'react';
import { Flag } from 'lucide-react';

import { cn } from '@/lib/utils';
import type { CharacterDetailTab } from './character-detail-sheet';
import { socialCount } from './character-social-bar';

export function CharacterDetailTabRow({
  tabsId,
  tab,
  commentCount,
  showReport,
  reportButtonRef,
  onSelectTab,
  onOpenReport,
}: {
  tabsId: string;
  tab: CharacterDetailTab;
  commentCount: number | undefined;
  showReport: boolean;
  reportButtonRef: React.RefObject<HTMLButtonElement>;
  onSelectTab: (next: CharacterDetailTab) => void;
  onOpenReport: () => void;
}) {
  return (
    <div className="flex shrink-0 items-center justify-between border-b border-border/60 px-5">
      <div role="tablist" aria-label="角色详情栏目" className="flex gap-6">
        {(['intro', 'comments'] as const).map((value) => (
          <button
            key={value}
            type="button"
            role="tab"
            aria-label={value === 'intro' ? '介绍' : '评论'}
            id={`${tabsId}-${value}`}
            aria-controls={`${tabsId}-${value}-panel`}
            aria-selected={tab === value}
            onClick={() => onSelectTab(value)}
            className={cn(
              'relative min-h-11 px-1 text-[13px] transition-colors',
              tab === value
                ? 'font-semibold text-foreground after:absolute after:inset-x-1 after:bottom-0 after:h-0.5 after:rounded-full after:bg-primary'
                : 'text-muted-foreground'
            )}
          >
            {value === 'intro' ? (
              '介绍'
            ) : (
              <>
                评论
                <span className="ml-1.5 text-[10px] font-normal text-muted-foreground">
                  {socialCount(commentCount, '')}
                </span>
              </>
            )}
          </button>
        ))}
      </div>
      {showReport ? (
        <button
          ref={reportButtonRef}
          type="button"
          aria-label="举报角色卡"
          onClick={onOpenReport}
          className="flex min-h-11 shrink-0 items-center gap-1 px-1.5 text-xs text-muted-foreground transition-colors hover:text-foreground active:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
        >
          <Flag className="size-3.5 shrink-0" strokeWidth={1.75} aria-hidden />
          <span>举报</span>
        </button>
      ) : null}
    </div>
  );
}
