'use client';

import { useState } from 'react';
import { ArrowLeft, Plus } from 'lucide-react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useCardModLibraryQuery } from '@/lib/api/card-mods';
import { usePageReady } from '@/lib/perf/page-ready';
import { useTelegramBackButton } from '@/lib/telegram';
import { OwnedMods, SearchBox } from './mod-lists';
import { FIRST_PICK, ModMarket, type MarketPick } from './mod-market';
import { ModTabs } from './mod-sheet';
import { CARD_MODS_PATH, MY_CARD_MODS_PATH } from './paths';
import { useModDesk } from './use-mod-desk';

/** 不在对话里逛市场：看、做、开成全局。 */
export function ModsPage() {
  const router = useRouter();
  const fromUrl = useSearchParams().get('tab');
  const [mine, setMine] = useState(fromUrl === 'mine');
  const [search, setSearch] = useState('');
  const [pick, setPick] = useState<MarketPick>(FIRST_PICK);
  const desk = useModDesk({ chat: null, cardTitle: '', from: MY_CARD_MODS_PATH });
  const library = useCardModLibraryQuery();
  usePageReady(CARD_MODS_PATH, true, true, false);
  const back = () => router.push('/creation');
  useTelegramBackButton(back);
  const change = (patch: Partial<MarketPick>) => setPick((now) => ({ ...now, ...patch }));
  // 先换页签再改地址：等路由走完才换会慢半拍
  const go = (tab: 'market' | 'mine') => {
    setMine(tab === 'mine');
    router.replace(tab === 'mine' ? MY_CARD_MODS_PATH : CARD_MODS_PATH, { scroll: false });
  };
  return (
    <main className="mx-auto min-h-[100svh] w-full max-w-lg bg-background px-4 pb-[calc(env(safe-area-inset-bottom)+1.5rem)] text-foreground pc:max-w-[48rem]">
      <div className="sticky top-0 z-20 -mx-4 bg-background px-4 pb-2.5 pt-[calc(env(safe-area-inset-top)+0.375rem)]">
        <header className="flex items-center">
          <button
            type="button"
            aria-label="返回"
            onClick={back}
            className="-ml-2 grid size-11 place-items-center"
          >
            <ArrowLeft className="size-5" aria-hidden />
          </button>
          <h1 className="flex-1 text-[17px] font-semibold">MOD</h1>
          <button
            type="button"
            onClick={() => desk.create()}
            className="inline-flex min-h-10 items-center gap-1 rounded-xl border border-primary/35 bg-card px-3 text-[13px] font-semibold"
          >
            <Plus className="size-4 text-primary" aria-hidden />
            新建
          </button>
        </header>
        <ModTabs
          label="MOD 分类"
          tabs={[
            ['market', '市场'],
            ['mine', '我的', library.data?.items.length],
          ]}
          tab={mine ? 'mine' : 'market'}
          onTab={go}
        />
        <div className="mt-2.5 flex">
          <SearchBox value={search} onChange={setSearch} />
        </div>
      </div>
      {mine ? (
        <OwnedMods
          desk={desk}
          search={search}
          onTag={(tag) => {
            change({ tag });
            go('market');
          }}
        />
      ) : (
        <ModMarket desk={desk} characterId={null} search={search} pick={pick} onPick={change} />
      )}
      {desk.sheets}
    </main>
  );
}
