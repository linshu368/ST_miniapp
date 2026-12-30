'use client';

import { useRouter } from 'next/navigation';
import { ChevronRight } from 'lucide-react';
import type { ExitRelayCardSummary } from '@miniapp/shared';
import { CharacterCoverImage } from '@/components/characters/character-cover-image';
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet';
import { useTelegramBackButton } from '@/lib/telegram';

export interface ExitCardRelaySheetProps {
  open: boolean;
  cards: readonly ExitRelayCardSummary[];
  onOpenChange: (open: boolean) => void;
  onSelectCard: (characterId: string) => void;
  onLeaveToLobby: () => void;
}

// [EXP: stage3-2026-12-29-exit-card-relay]
export function ExitCardRelaySheet({
  open,
  cards,
  onOpenChange,
  onSelectCard,
  onLeaveToLobby,
}: ExitCardRelaySheetProps) {
  const router = useRouter();
  useTelegramBackButton(open ? onLeaveToLobby : null, 'dialog');

  const handleCardClick = (characterId: string) => {
    onSelectCard(characterId);
    router.push(`/chat/${characterId}`, { scroll: false });
  };

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="bottom"
        className="mx-auto max-h-[85dvh] max-w-lg overflow-y-auto overscroll-contain rounded-t-[28px] px-5 pb-[calc(env(safe-area-inset-bottom)+1rem)] pt-4 motion-reduce:animate-none"
      >
        <div className="pr-7">
          <SheetTitle className="text-base font-semibold tracking-tight">换个口味试试？</SheetTitle>
          <SheetDescription className="mt-1 text-xs leading-5 text-muted-foreground">
            挑一个高人气角色直接开聊，也可以返回大厅慢慢逛
          </SheetDescription>
        </div>

        <div className="mt-4 space-y-2.5">
          {cards.map((card) => (
            <button
              key={card.id}
              type="button"
              onClick={() => handleCardClick(card.id)}
              className="flex w-full items-center gap-3.5 rounded-2xl border border-border/70 bg-secondary/50 p-2.5 text-left transition-opacity active:opacity-80 dark:border-white/[0.08] dark:bg-white/[0.035]"
            >
              <div className="relative aspect-[3/4] w-14 shrink-0 overflow-hidden rounded-xl">
                <CharacterCoverImage
                  characterId={card.id}
                  name={card.name}
                  avatarUrl={card.avatar_url}
                  eager
                />
              </div>
              <div className="min-w-0 flex-1">
                <p className="line-clamp-2 text-sm font-medium leading-snug text-foreground">
                  {card.name}
                </p>
                {card.tags.length > 0 ? (
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {card.tags.map((tag) => (
                      <span
                        key={tag}
                        className="rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-primary"
                      >
                        {tag}
                      </span>
                    ))}
                  </div>
                ) : null}
              </div>
              <span className="flex shrink-0 items-center gap-0.5 rounded-xl bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground">
                开聊
                <ChevronRight className="size-3.5" aria-hidden />
              </span>
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={onLeaveToLobby}
          className="mt-3.5 flex min-h-11 w-full items-center justify-center rounded-xl bg-secondary text-[13px] font-medium text-muted-foreground transition-opacity active:opacity-80 dark:bg-white/[0.05]"
        >
          直接返回大厅
        </button>
      </SheetContent>
    </Sheet>
  );
}
