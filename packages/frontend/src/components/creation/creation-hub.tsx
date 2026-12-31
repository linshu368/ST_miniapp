'use client';

import { useQueryClient } from '@tanstack/react-query';
import {
  ArrowUpRight,
  ChartNoAxesColumnIncreasing,
  ChevronRight,
  Star,
  UserRoundPen,
} from 'lucide-react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useState } from 'react';

import { AdvancedEntryCard } from '@/components/advanced-card/advanced-entry-card';
import { ModEntryCard } from '@/components/card-mods/mod-entry-card';
import { CREATED_CARD_MODS_PATH } from '@/components/card-mods/paths';
import { CharacterCard } from '@/components/characters/character-card';
import type { CharacterDetailTab } from '@/components/characters/character-detail-sheet';
import { useCharacterSocialsQuery } from '@/lib/api/character-social';
import { prefetchCreatorAnalyticsOverview } from '@/lib/api/creator-analytics';
import { useFavoritesQuery } from '@/lib/api/favorites';
import { chatEntryPath } from '@/lib/chat-entry';
import { useFreshAfterFetch, usePageReady } from '@/lib/perf/page-ready';
import { startPendingAction, trackInstantInteraction } from '@/lib/perf/action-tracker';
import { useFeature } from '@/lib/policy/use-feature';
import { cn } from '@/lib/utils';
import { createUuid } from '@/lib/uuid';
import { markFreshDraftId } from './character-editor-draft';
import { ImageStudioEntry } from './image-studio-entry';

const CreatedCharacters = dynamic(
  () => import('./created-characters').then((m) => m.CreatedCharacters),
  {
    ssr: false,
    loading: () => (
      <div role="status" className="py-12 text-center text-sm text-muted-foreground">
        正在读取你的角色…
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
const CharacterDetailSheet = dynamic(
  () =>
    import('@/components/characters/character-detail-sheet').then((m) => m.CharacterDetailSheet),
  { ssr: false }
);
const CreationBenefitsSheet = dynamic(
  () => import('./creation-benefits-sheet').then((m) => m.CreationBenefitsSheet),
  { ssr: false }
);

function CreationHeroCard({
  onOpenBenefits,
  onWarmNewCharacter,
  onStartNewCharacter,
}: {
  onOpenBenefits: () => void;
  onWarmNewCharacter: () => void;
  onStartNewCharacter: () => void;
}) {
  return (
    <article className="relative overflow-hidden rounded-[22px] border border-primary/25 bg-gradient-to-br from-accent via-card to-card p-5">
      <div
        className="pointer-events-none absolute -right-10 -top-16 size-48 rounded-full bg-primary/5"
        aria-hidden
      />
      <div className="relative flex items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-xl font-semibold tracking-tight text-foreground">
            <UserRoundPen className="size-5 text-primary" strokeWidth={1.5} aria-hidden />
            创作角色卡
          </h2>
          <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
            写下想法，AI 帮你完善角色
          </p>
        </div>
        <button
          type="button"
          onClick={onOpenBenefits}
          className="-mr-2 -mt-2 inline-flex min-h-11 shrink-0 items-center gap-0.5 rounded-lg px-2 text-xs text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          创作权益
          <ChevronRight className="size-3" aria-hidden />
        </button>
      </div>

      <div className="relative my-5 grid grid-cols-2 divide-x divide-primary/15">
        <div className="pr-3">
          <p className="text-xs leading-relaxed text-muted-foreground">他人使用消耗星尘</p>
          <p className="mt-1 flex items-baseline gap-1.5 text-primary">
            <strong className="text-[30px] font-semibold leading-tight tracking-[-0.045em] min-[360px]:text-[34px]">
              40<span className="ml-0.5 text-xl">%</span>
            </strong>
            <span className="whitespace-nowrap text-xs">奖励给你</span>
          </p>
        </div>
        <div className="pl-4">
          <p className="text-xs leading-relaxed text-muted-foreground">公开后自己用</p>
          <p className="mt-1 flex items-baseline gap-1.5 text-primary">
            <strong className="text-[30px] font-semibold leading-tight tracking-[-0.045em] min-[360px]:text-[34px]">
              6<span className="ml-1 text-xl">折</span>
            </strong>
            <span className="whitespace-nowrap text-xs">全部模型</span>
          </p>
        </div>
      </div>

      <button
        type="button"
        onPointerEnter={onWarmNewCharacter}
        onTouchStart={onWarmNewCharacter}
        onFocus={onWarmNewCharacter}
        onClick={onStartNewCharacter}
        className="relative flex min-h-12 w-full items-center justify-center gap-2 rounded-xl border border-primary/30 bg-primary px-4 text-sm font-semibold text-primary-foreground transition-colors active:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card"
      >
        开始创作角色
        <ArrowUpRight className="size-4" strokeWidth={1.8} aria-hidden />
      </button>
    </article>
  );
}

function CreationEntries({
  onBenefits,
  onWarmNewCharacter,
  onStartNewCharacter,
}: {
  onBenefits: () => void;
  onWarmNewCharacter: () => void;
  onStartNewCharacter: () => void;
}) {
  return (
    <section
      aria-label="创作入口"
      className="space-y-3 pc:grid pc:grid-cols-[1.15fr_1fr] pc:gap-4 pc:space-y-0 pc:[&>article:first-child]:row-span-2 pc:[&>button]:col-span-2"
    >
      <CreationHeroCard
        onOpenBenefits={onBenefits}
        onWarmNewCharacter={onWarmNewCharacter}
        onStartNewCharacter={onStartNewCharacter}
      />
      <AdvancedEntryCard />
      <ModEntryCard />
      <ImageStudioEntry />
    </section>
  );
}

/** 收藏、我的创作各自再分的小类 */
function SpaceKinds<T extends string>({
  label,
  current,
  items,
}: {
  label: string;
  current: T;
  items: ReadonlyArray<{ key: T; label: string; href: string }>;
}) {
  return (
    <nav aria-label={label} className="-mt-1 mb-4 flex gap-2">
      {items.map((item) => (
        <Link
          key={item.key}
          href={item.href}
          replace
          scroll={false}
          prefetch={false}
          aria-current={current === item.key ? 'page' : undefined}
          className={cn(
            'flex min-h-9 items-center rounded-full border px-4 text-[13px] transition-colors',
            current === item.key
              ? 'border-primary/30 bg-primary/10 text-primary'
              : 'border-transparent text-muted-foreground'
          )}
        >
          {item.label}
        </Link>
      ))}
    </nav>
  );
}

export function CreationHub() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const searchParams = useSearchParams();
  const tab = searchParams.get('tab') === 'created' ? 'created' : 'favorites';
  // 收藏里再分「角色 / 小说」；放在 URL 里，从阅读页返回仍停在原小栏
  const favoriteKind = searchParams.get('fav') === 'novels' ? 'novels' : 'characters';
  const modsOpen = useFeature('creation.advanced').enabled;
  // 我的创作里再分「角色 / MOD」，同样放在 URL 里
  const createdKind = searchParams.get('made') === 'mods' ? 'mods' : 'characters';
  const [benefitsOpen, setBenefitsOpen] = useState(false);
  const [preview, setPreview] = useState<{ id: string; tab: CharacterDetailTab } | null>(null);
  const warmNewCharacter = useCallback(() => {
    void Promise.resolve(router.prefetch('/creation/characters/new')).catch(() => {});
  }, [router]);
  const startNewCharacter = useCallback(() => {
    const draftId = createUuid();
    markFreshDraftId(draftId);
    startPendingAction('creation_new_character', { route: '/creation' });
    router.push(`/creation/characters/new?draft=${draftId}`);
  }, [router]);
  const warmAnalytics = useCallback(() => {
    void Promise.resolve(router.prefetch('/creation/data')).catch(() => {});
    void prefetchCreatorAnalyticsOverview(queryClient);
  }, [queryClient, router]);
  const favorites = useFavoritesQuery();
  const favoritesFresh = useFreshAfterFetch(
    favorites.isFetching,
    favorites.data !== undefined,
    favorites.isError
  );
  // 创作按钮、图片入口和栏目导航已是可交互主内容；下方收藏读取不应绑死整页 ready。
  usePageReady('/creation', true, favoritesFresh, false);
  const cards = favorites.data?.characters ?? [];
  useCharacterSocialsQuery(
    cards.map((card) => card.id),
    tab === 'favorites'
  );
  const openCharacter = useCallback((id: string) => setPreview({ id, tab: 'intro' }), []);
  const openComments = useCallback((id: string) => setPreview({ id, tab: 'comments' }), []);

  return (
    <main className="mx-auto min-h-[70svh] w-full max-w-lg px-4 pb-7 pt-[calc(1.25rem+env(safe-area-inset-top))] sm:px-5 pc:max-w-[64rem] pc:px-8">
      <header className="mb-5 flex items-center justify-between">
        <h1 className="text-2xl font-semibold tracking-tight text-foreground">创作</h1>
      </header>

      <CreationEntries
        onBenefits={() => setBenefitsOpen(true)}
        onWarmNewCharacter={warmNewCharacter}
        onStartNewCharacter={startNewCharacter}
      />

      <section aria-labelledby="creation-space-title" className="mt-7">
        <h2
          id="creation-space-title"
          className="text-lg font-semibold tracking-tight text-foreground"
        >
          我的空间
        </h2>
        <nav aria-label="空间分类" className="mb-5 mt-2 flex gap-6 border-b border-border/60">
          {(
            [
              { key: 'favorites', label: '收藏' },
              { key: 'created', label: '我的创作' },
            ] as const
          ).map((item) => (
            <Link
              key={item.key}
              href={`/creation?tab=${item.key}`}
              replace
              scroll={false}
              prefetch={false}
              onClick={() => trackInstantInteraction('creation_tab_switch', '/creation')}
              aria-current={tab === item.key ? 'page' : undefined}
              className={cn(
                'relative flex min-h-12 items-center py-3 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                tab === item.key ? 'font-semibold text-primary' : 'text-muted-foreground'
              )}
            >
              {item.label}
              {tab === item.key && (
                <span
                  className="absolute inset-x-0 bottom-[-1px] h-0.5 rounded-full bg-primary"
                  aria-hidden
                />
              )}
            </Link>
          ))}
        </nav>

        {tab === 'favorites' ? (
          <SpaceKinds
            label="收藏分类"
            current={favoriteKind}
            items={[
              { key: 'characters', label: '角色', href: '/creation?tab=favorites' },
              { key: 'novels', label: '小说', href: '/creation?tab=favorites&fav=novels' },
            ]}
          />
        ) : modsOpen ? (
          <SpaceKinds
            label="创作分类"
            current={createdKind}
            items={[
              { key: 'characters', label: '角色', href: '/creation?tab=created' },
              { key: 'mods', label: 'MOD', href: CREATED_CARD_MODS_PATH },
            ]}
          />
        ) : null}
        {tab === 'favorites' && favoriteKind === 'novels' ? (
          <LikedNovels />
        ) : tab === 'favorites' ? (
          <div aria-label="收藏的角色">
            {favorites.isPending ? (
              <div
                className="grid grid-cols-2 gap-3 pc:grid-cols-4"
                role="status"
                aria-label="正在读取收藏"
              >
                {[0, 1, 2, 3].map((key) => (
                  <div
                    key={key}
                    className="aspect-[3/4] animate-pulse rounded-2xl bg-secondary dark:bg-white/[0.035] motion-reduce:animate-none"
                  />
                ))}
              </div>
            ) : favorites.isError ? (
              <div className="rounded-2xl border border-border/70 px-5 py-10 text-center">
                <p className="text-sm text-foreground" role="alert">
                  暂时没能加载收藏
                </p>
                <button
                  type="button"
                  onClick={() => void favorites.refetch()}
                  disabled={favorites.isFetching}
                  className="mt-4 min-h-11 rounded-xl border border-border px-5 text-sm text-primary disabled:opacity-50"
                >
                  {favorites.isFetching ? '重试中…' : '重新加载'}
                </button>
              </div>
            ) : cards.length ? (
              <div className="grid grid-cols-2 items-start gap-3 pc:grid-cols-4">
                {cards.map((character, index) => (
                  <CharacterCard
                    key={character.id}
                    character={character}
                    onSelect={openCharacter}
                    onComments={openComments}
                    priority={index < 2}
                  />
                ))}
              </div>
            ) : (
              <div className="flex min-h-[280px] flex-col items-center justify-center text-center">
                <Star
                  className="mb-4 size-8 text-muted-foreground"
                  strokeWidth={1.35}
                  aria-hidden
                />
                <h3 className="text-sm font-medium text-foreground">喜欢的角色，收藏在这里</h3>
                <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
                  找到喜欢的角色，下次就能直接回来。
                </p>
                <Link
                  href="/characters"
                  className="mt-5 flex min-h-11 items-center rounded-xl border border-border bg-secondary/50 px-5 text-xs text-primary"
                >
                  去发现角色
                </Link>
              </div>
            )}
          </div>
        ) : createdKind === 'mods' ? (
          <CreatedMods />
        ) : (
          <>
            <div className="mb-3 flex items-center justify-between">
              <span className="text-xs text-muted-foreground">我的角色作品</span>
              <Link
                href="/creation/data"
                prefetch={false}
                onPointerEnter={warmAnalytics}
                onTouchStart={warmAnalytics}
                onFocus={warmAnalytics}
                className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-primary/25 bg-primary/10 px-3 text-[13px] font-medium text-primary transition-colors active:bg-primary/20"
              >
                <ChartNoAxesColumnIncreasing className="size-4" strokeWidth={1.6} aria-hidden />
                创作数据
                <ArrowUpRight className="size-3.5" aria-hidden />
              </Link>
            </div>
            <CreatedCharacters />
          </>
        )}
      </section>

      {preview ? (
        <CharacterDetailSheet
          characterId={preview.id}
          summary={cards.find((card) => card.id === preview.id)}
          initialTab={preview.tab}
          onClose={() => setPreview(null)}
          onEnter={(id, sessionId) =>
            router.push(chatEntryPath(id, { sessionId, source: 'space' }))
          }
        />
      ) : null}
      {benefitsOpen ? (
        <CreationBenefitsSheet open={benefitsOpen} onOpenChange={setBenefitsOpen} />
      ) : null}
    </main>
  );
}
