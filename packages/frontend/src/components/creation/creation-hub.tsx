'use client';

import { ChevronRight } from 'lucide-react';
import dynamic from 'next/dynamic';
import { useState } from 'react';

import { useFavoritesQuery } from '@/lib/api/favorites';
import { useFreshAfterFetch, usePageReady } from '@/lib/perf/page-ready';
import { CreationEntries } from './creation-entries';
import { CreationSpace } from './creation-space';

const CreationBenefitsSheet = dynamic(
  () => import('./creation-benefits-sheet').then((m) => m.CreationBenefitsSheet),
  { ssr: false }
);

export function CreationHub() {
  const [benefitsOpen, setBenefitsOpen] = useState(false);
  const favorites = useFavoritesQuery();
  const favoritesFresh = useFreshAfterFetch(
    favorites.isFetching,
    favorites.data !== undefined,
    favorites.isError
  );
  // 创作按钮和栏目导航已是可交互主内容；下方收藏读取不应绑死整页 ready。
  usePageReady('/creation', true, favoritesFresh, false);

  return (
    <main className="mx-auto min-h-[70svh] w-full max-w-lg px-4 pb-7 pt-[calc(0.875rem+env(safe-area-inset-top))] sm:px-5 pc:max-w-[64rem] pc:px-8">
      <header className="mb-2.5 flex items-center justify-between">
        <h1 className="text-2xl font-semibold tracking-tight text-foreground">创作</h1>
        <button
          type="button"
          onClick={() => setBenefitsOpen(true)}
          className="-mr-2 inline-flex min-h-11 shrink-0 items-center gap-0.5 rounded-lg px-2 text-[13px] text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          创作权益
          <ChevronRight className="size-3.5" aria-hidden />
        </button>
      </header>
      <CreationEntries />
      <CreationSpace />
      {benefitsOpen ? (
        <CreationBenefitsSheet open={benefitsOpen} onOpenChange={setBenefitsOpen} />
      ) : null}
    </main>
  );
}
