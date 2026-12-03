'use client';

import Link from 'next/link';
import { ChevronRight, Sparkles, X } from 'lucide-react';
import type { OnboardingStarterCard } from '@miniapp/shared';
import { chatEntryPath } from '@/lib/chat-entry';

export function StarterCardsGuide({
  cards,
  onStart,
  onSkip,
}: {
  cards: readonly OnboardingStarterCard[];
  onStart: () => void;
  onSkip: () => void;
}) {
  return (
    <aside
      aria-label="新手快速开聊推荐"
      className="mx-4 mb-2 mt-3 rounded-2xl border border-primary/20 bg-primary/[0.05] px-3.5 pb-3 pt-2.5 sm:mx-6"
    >
      <div className="flex items-center gap-2">
        <Sparkles className="size-4 shrink-0 text-primary" aria-hidden />
        <div className="min-w-0 flex-1">
          <p className="text-[13px] font-semibold text-foreground">新人免费畅聊 · 挑一个立刻开聊</p>
        </div>
        <button
          type="button"
          onClick={onSkip}
          aria-label="跳过新手引导"
          className="-mr-2 inline-flex size-10 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <X className="size-3.5" aria-hidden />
        </button>
      </div>
      <div className="mt-1.5 flex flex-col gap-2">
        {cards.slice(0, 3).map((card) => (
          <Link
            key={card.id}
            href={chatEntryPath(card.id, { source: 'discover' })}
            onClick={onStart}
            className="flex min-h-[54px] items-center gap-2.5 rounded-xl border border-border/60 bg-card/80 p-2 transition-colors hover:border-primary/40 active:bg-card focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {card.avatar_url ? (
              <img
                src={card.avatar_url}
                alt={card.name}
                loading="lazy"
                className="size-10 shrink-0 rounded-lg object-cover"
              />
            ) : (
              <div
                aria-hidden
                className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-primary/15 text-xs font-semibold text-primary"
              >
                {card.name.slice(0, 1)}
              </div>
            )}
            <div className="min-w-0 flex-1">
              <p className="truncate text-[13px] font-medium text-foreground">{card.name}</p>
              {card.tagline ? (
                <p className="mt-0.5 truncate text-[11px] text-muted-foreground">{card.tagline}</p>
              ) : null}
            </div>
            <span className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-primary/15 px-2.5 py-1 text-[11px] font-medium text-primary">
              开聊
              <ChevronRight className="size-3" aria-hidden />
            </span>
          </Link>
        ))}
      </div>
    </aside>
  );
}
