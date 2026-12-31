'use client';

import { useLayoutEffect, useRef, useState } from 'react';
import { Plus } from 'lucide-react';
import { usePullDownToClose } from '@/components/chat/use-pull-down-close';
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet';
import { useActiveCardModsQuery, useCardModLibraryQuery } from '@/lib/api/card-mods';
import { useTelegramBackButton } from '@/lib/telegram';
import { cn } from '@/lib/utils';
import { ActiveMods } from './mod-active';
import { OwnedMods, SearchBox } from './mod-lists';
import { FIRST_PICK, ModMarket, type MarketPick } from './mod-market';
import type { ModChat } from './paths';
import { useModDesk } from './use-mod-desk';

export type ModTab = 'market' | 'owned' | 'active';

interface ModSheetProps {
  chat: ModChat;
  cardTitle: string;
  firstTab: ModTab;
  /** 做完 MOD 回到哪里 */
  returnTo: string;
}

/** 对话页的 MOD 弹层。每次打开都从头开始，不记上次搜了什么。 */
export function ModSheet({
  open,
  onClose,
  ...props
}: ModSheetProps & { open: boolean; onClose: () => void }) {
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null);
  usePullDownToClose(scroller, onClose);
  useTelegramBackButton(open ? onClose : null, 'dialog');
  return (
    <Sheet open={open} onOpenChange={(next) => !next && onClose()}>
      <SheetContent
        ref={setScroller}
        side="bottom"
        // 第一个能聚焦的是搜索框，手机上会一打开就弹键盘
        onOpenAutoFocus={(event) => event.preventDefault()}
        className="chat-scroll-area flex h-[88dvh] flex-col overflow-y-auto rounded-t-3xl border-border bg-background px-4"
      >
        <SheetDescription className="sr-only">给这段对话挑 MOD</SheetDescription>
        <SheetBody {...props} />
      </SheetContent>
    </Sheet>
  );
}

function SheetBody({ chat, cardTitle, firstTab, returnTo }: ModSheetProps) {
  const [tab, setTab] = useState<ModTab>(firstTab);
  // 三栏共用一个滚动区，换栏要从头看起
  const list = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    list.current?.closest('[role="dialog"]')?.scrollTo({ top: 0 });
  }, [tab]);
  const [search, setSearch] = useState('');
  const [pick, setPick] = useState<MarketPick>(FIRST_PICK);
  const desk = useModDesk({ chat, cardTitle, from: returnTo, onWritten: setTab });
  const library = useCardModLibraryQuery();
  const active = useActiveCardModsQuery(chat.sessionId);
  const change = (patch: Partial<MarketPick>) => setPick((now) => ({ ...now, ...patch }));
  const findTag = (tag: string) => {
    change({ tag });
    setTab('market');
  };
  const tabs: Array<[ModTab, string, number?]> = [
    ['market', '市场'],
    ['owned', '已拥有', library.data?.items.length],
    ['active', '生效中', active.data?.items.length],
  ];
  return (
    <>
      <div className="sticky top-0 z-10 -mx-4 shrink-0 bg-background px-4 pb-2.5 pt-5">
        <SheetTitle className="text-[16px] font-bold">MOD</SheetTitle>
        <div className="mt-3 flex gap-2">
          <SearchBox
            value={search}
            onChange={(value) => {
              setSearch(value);
              // 「生效中」不用搜，直接带去市场
              if (tab === 'active') setTab('market');
            }}
          />
          <button
            type="button"
            onClick={() => desk.create(tab === 'market' && pick.kind === 'card')}
            className="inline-flex h-[42px] shrink-0 items-center gap-1 rounded-xl border border-primary/35 bg-card px-3 text-[13px] font-semibold"
          >
            <Plus className="size-4 text-primary" aria-hidden />
            新建
          </button>
        </div>
        <ModTabs label="MOD 分类" tabs={tabs} tab={tab} onTab={setTab} />
      </div>
      <div ref={list} className="flex-1 pb-4">
        {tab === 'market' ? (
          <ModMarket
            desk={desk}
            characterId={chat.characterId}
            search={search}
            pick={pick}
            onPick={change}
          />
        ) : null}
        {tab === 'owned' ? <OwnedMods desk={desk} search={search} onTag={findTag} /> : null}
        {tab === 'active' ? (
          <ActiveMods sessionId={chat.sessionId} cardTitle={cardTitle} desk={desk} />
        ) : null}
      </div>
      <p className="sticky bottom-0 -mx-4 shrink-0 border-t border-border bg-background px-4 pb-[calc(env(safe-area-inset-bottom)+0.75rem)] pt-2.5 text-center text-xs text-muted-foreground">
        开关马上生效，不用保存
      </p>
      {desk.sheets}
    </>
  );
}

export function ModTabs<T extends string>({
  label,
  tabs,
  tab,
  onTab,
}: {
  label: string;
  /** 编号、名字、数量 */
  tabs: ReadonlyArray<[T, string, number?]>;
  tab: T;
  onTab: (tab: T) => void;
}) {
  return (
    <div
      role="tablist"
      aria-label={label}
      className="mt-2.5 flex rounded-full border border-border bg-card p-[3px]"
    >
      {tabs.map(([value, name, count]) => (
        <button
          key={value}
          type="button"
          role="tab"
          aria-selected={value === tab}
          onClick={() => onTab(value)}
          className={cn(
            'min-h-9 flex-1 whitespace-nowrap rounded-full px-2 text-[13px] text-muted-foreground',
            value === tab &&
              'bg-primary/10 font-semibold text-primary shadow-[inset_0_0_0_1px_hsl(var(--primary)/0.25)]'
          )}
        >
          {name}
          {count ? ` ${count}` : ''}
        </button>
      ))}
    </div>
  );
}
