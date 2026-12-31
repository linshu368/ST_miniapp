'use client';

import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useEffect } from 'react';

import { CREATED_CARD_MODS_PATH } from '@/components/card-mods/paths';
import { useCreatorCharactersQuery } from '@/lib/api/creator-characters';
import { useFavoritesQuery } from '@/lib/api/favorites';
import { trackInstantInteraction } from '@/lib/perf/action-tracker';
import { useFeature } from '@/lib/policy/use-feature';
import { cn } from '@/lib/utils';
import { readCardKind, rememberCardKind } from './card-kind';
import { FavoriteCharacters } from './favorite-characters';

const CreatedCharacters = dynamic(
  () => import('./created-characters').then((m) => m.CreatedCharacters),
  {
    ssr: false,
    loading: () => (
      <div role="status" className="py-12 text-center text-sm text-muted-foreground">
        正在读取你的创作…
      </div>
    ),
  }
);
const CreatedMods = dynamic(
  () => import('@/components/card-mods/created-mods').then((m) => m.CreatedMods),
  { ssr: false }
);
const LikedNovels = dynamic(
  () => import('@/components/novels/liked-novels').then((m) => m.LikedNovels),
  {
    ssr: false,
    loading: () => (
      <div role="status" className="py-12 text-center text-sm text-muted-foreground">
        正在读取收藏的小说…
      </div>
    ),
  }
);

const TABS = [
  { key: 'favorites', label: '收藏' },
  { key: 'created', label: '我的创作' },
] as const;

/** 两栏各自再分的小类，都写进地址：从别的页返回仍停在原小类 */
const FAVORITE_KINDS = [
  { key: 'characters', label: '角色', href: '/creation?tab=favorites&fav=characters' },
  { key: 'world', label: '大世界', href: '/creation?tab=favorites&fav=world' },
  { key: 'novels', label: '小说', href: '/creation?tab=favorites&fav=novels' },
];
const CREATED_KINDS = [
  { key: 'characters', label: '角色', href: '/creation?tab=created&made=characters' },
  { key: 'world', label: '大世界', href: '/creation?tab=created&made=world' },
  { key: 'mods', label: 'MOD', href: CREATED_CARD_MODS_PATH },
];

function KindNav({
  label,
  current,
  items,
}: {
  label: string;
  current: string;
  items: ReadonlyArray<{ key: string; label: string; href: string }>;
}) {
  return (
    <nav aria-label={label} className="-mr-1 ml-auto flex">
      {items.map((item) => (
        <Link
          key={item.key}
          href={item.href}
          replace
          scroll={false}
          prefetch={false}
          aria-current={current === item.key ? 'page' : undefined}
          className="flex min-h-11 items-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span
            className={cn(
              'rounded-full px-2 py-1.5 text-[13px] leading-none transition-colors min-[360px]:px-2.5',
              current === item.key ? 'bg-primary/10 text-primary' : 'text-muted-foreground'
            )}
          >
            {item.label}
          </span>
        </Link>
      ))}
    </nav>
  );
}

/** 创作页下半部分：收藏和我的创作。 */
export function CreationSpace() {
  const search = useSearchParams();
  const tab = search.get('tab') === 'created' ? 'created' : 'favorites';
  const worlds = useFeature('creation.advanced').enabled;
  const favorites = useFavoritesQuery();
  const created = useCreatorCharactersQuery(tab === 'created');
  const novels = tab === 'favorites' && search.get('fav') === 'novels';
  const mods = tab === 'created' && search.get('made') === 'mods';
  const cards = (tab === 'created' ? created.data : favorites.data)?.characters ?? [];
  const chosen = search.get(tab === 'created' ? 'made' : 'fav');
  const kind = readCardKind(tab, chosen, cards);
  useEffect(() => {
    if (chosen === 'characters' || chosen === 'world') rememberCardKind(tab, chosen);
  }, [tab, chosen]);

  return (
    <section aria-label="我的空间" className="mt-3">
      <div className="mb-3.5 flex items-center gap-4 border-b border-border/60 min-[360px]:gap-5">
        <nav aria-label="空间分类" className="flex gap-4 min-[360px]:gap-5">
          {TABS.map((item) => (
            <Link
              key={item.key}
              href={`/creation?tab=${item.key}`}
              replace
              scroll={false}
              prefetch={false}
              onClick={() => trackInstantInteraction('creation_tab_switch', '/creation')}
              aria-current={tab === item.key ? 'page' : undefined}
              className={cn(
                'relative flex min-h-12 items-center whitespace-nowrap text-base transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                tab === item.key ? 'font-semibold text-foreground' : 'text-muted-foreground'
              )}
            >
              {item.label}
              {tab === item.key ? (
                <span
                  className="absolute inset-x-0 bottom-[-1px] h-0.5 rounded-full bg-primary"
                  aria-hidden
                />
              ) : null}
            </Link>
          ))}
        </nav>
        {tab === 'favorites' ? (
          <KindNav label="收藏分类" current={novels ? 'novels' : kind} items={FAVORITE_KINDS} />
        ) : worlds ? (
          <KindNav label="创作分类" current={mods ? 'mods' : kind} items={CREATED_KINDS} />
        ) : null}
      </div>
      {novels ? (
        <LikedNovels />
      ) : tab === 'favorites' ? (
        <FavoriteCharacters key={kind} kind={kind} />
      ) : mods ? (
        <CreatedMods />
      ) : (
        <CreatedCharacters key={kind} kind={worlds ? kind : null} />
      )}
    </section>
  );
}
