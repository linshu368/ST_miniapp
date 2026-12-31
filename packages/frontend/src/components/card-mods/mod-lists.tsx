'use client';

import { useState, type ReactNode } from 'react';
import { Loader2, Search } from 'lucide-react';
import type { CardModItem } from '@miniapp/shared';
import { findModelName } from '@/components/continuations/continuation-share-parts';
import { useCardModLibraryQuery } from '@/lib/api/card-mods';
import { useModelCatalogQuery } from '@/lib/api/models';
import { ModCard } from './mod-item';
import { matchesSearch } from './mod-text';
import type { ModDesk } from './use-mod-desk';

export const Nothing = ({ children }: { children: ReactNode }) => (
  <p className="py-11 text-center text-[13px] text-muted-foreground">{children}</p>
);

export function GroupTitle({ children, note }: { children: ReactNode; note?: ReactNode }) {
  return (
    <h3 className="mt-5 flex items-baseline gap-2 text-[13px] font-semibold first:mt-1">
      {children}
      {note ? (
        <span className="text-[11.5px] font-normal text-muted-foreground">{note}</span>
      ) : null}
    </h3>
  );
}

/** 读取中、没读出来、读到了三种样子 */
export function Loaded<T>({
  query,
  children,
}: {
  query: { data: T | undefined; isError: boolean; refetch: () => unknown };
  children: (data: T) => ReactNode;
}) {
  if (query.data) return <>{children(query.data)}</>;
  if (query.isError)
    return (
      <Nothing>
        没加载出来
        <button
          type="button"
          onClick={() => void query.refetch()}
          className="mx-auto block min-h-11 px-4 text-primary"
        >
          重试
        </button>
      </Nothing>
    );
  return (
    <div role="status" className="flex justify-center py-11 text-muted-foreground">
      <Loader2 className="size-5 animate-spin" aria-label="加载中" />
    </div>
  );
}

export function SearchBox({
  label = '搜索 MOD',
  placeholder = '搜名称、作者、标签',
  value,
  onChange,
}: {
  label?: string;
  placeholder?: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <label className="flex h-[42px] min-w-0 flex-1 items-center gap-2 rounded-xl border border-border bg-card px-3 text-muted-foreground focus-within:border-primary/60">
      <Search className="size-4 shrink-0" aria-hidden />
      <input
        type="search"
        aria-label={label}
        placeholder={placeholder}
        maxLength={60}
        autoComplete="off"
        enterKeyHint="search"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && !event.nativeEvent.isComposing) event.currentTarget.blur();
        }}
        className="min-w-0 flex-1 bg-transparent text-[15px] text-foreground outline-none placeholder:text-[13px] placeholder:text-muted-foreground"
      />
    </label>
  );
}

/** 一串 MOD；同时只展开一个。 */
export function ModCards({
  items,
  desk,
  canUse,
  onTag,
}: {
  items: CardModItem[];
  desk: ModDesk;
  canUse?: boolean;
  onTag?: (tag: string) => void;
}) {
  const [open, setOpen] = useState<string | null>(null);
  const catalog = useModelCatalogQuery({
    worldCard: true,
    enabled: items.some((item) => item.recommended_model),
  });
  return (
    <>
      {items.map((item) => (
        <ModCard
          key={item.id}
          item={item}
          desk={desk}
          canUse={canUse}
          open={open === item.id}
          modelName={findModelName(catalog.data?.catalog, item.recommended_model || null) ?? null}
          onToggle={() => setOpen((now) => (now === item.id ? null : item.id))}
          onTag={onTag}
        />
      ))}
    </>
  );
}

export function OwnedMods({
  desk,
  search,
  onTag,
}: {
  desk: ModDesk;
  search: string;
  onTag: (tag: string) => void;
}) {
  const query = useCardModLibraryQuery();
  return (
    <Loaded query={query}>
      {({ items }) => {
        const found = items.filter((item) => matchesSearch(item, search));
        const mine = found.filter((item) => item.mine);
        const others = found.filter((item) => !item.mine);
        if (!found.length) return <Nothing>{items.length ? '没有找到' : '还没有 MOD'}</Nothing>;
        return (
          <>
            {mine.length ? <GroupTitle>我做的</GroupTitle> : null}
            <ModCards items={mine} desk={desk} onTag={onTag} />
            {others.length ? <GroupTitle>用过的</GroupTitle> : null}
            <ModCards items={others} desk={desk} onTag={onTag} />
          </>
        );
      }}
    </Loaded>
  );
}
