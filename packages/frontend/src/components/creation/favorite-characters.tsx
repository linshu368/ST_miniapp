'use client';

import { Star } from 'lucide-react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useMemo, useState } from 'react';

import { CharacterCard } from '@/components/characters/character-card';
import type { CharacterDetailTab } from '@/components/characters/character-detail-sheet';
import { useCharacterSocialsQuery } from '@/lib/api/character-social';
import { useFavoritesQuery } from '@/lib/api/favorites';
import { chatEntryPath } from '@/lib/chat-entry';
import { rememberLobbyZone } from '@/lib/lobby-zone';
import { ofCardKind, type CardKind } from './card-kind';

const CharacterDetailSheet = dynamic(
  () =>
    import('@/components/characters/character-detail-sheet').then((m) => m.CharacterDetailSheet),
  { ssr: false }
);

const EMPTY: Record<CardKind, { title: string; go: string }> = {
  characters: { title: '喜欢的角色，收藏在这里', go: '去发现角色' },
  world: { title: '喜欢的大世界，收藏在这里', go: '去发现大世界' },
};

export function FavoriteCharacters({ kind }: { kind: CardKind }) {
  const router = useRouter();
  const favorites = useFavoritesQuery();
  const [preview, setPreview] = useState<{ id: string; tab: CharacterDetailTab } | null>(null);
  const cards = useMemo(
    () => (favorites.data?.characters ?? []).filter(ofCardKind(kind)),
    [favorites.data, kind]
  );
  useCharacterSocialsQuery(cards.map((card) => card.id));
  const openCharacter = useCallback((id: string) => setPreview({ id, tab: 'intro' }), []);
  const openComments = useCallback((id: string) => setPreview({ id, tab: 'comments' }), []);

  return (
    <div aria-label={kind === 'world' ? '收藏的大世界' : '收藏的角色'}>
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
        <div className="flex min-h-[220px] flex-col items-center justify-center text-center">
          <Star className="mb-4 size-8 text-muted-foreground" strokeWidth={1.35} aria-hidden />
          <h3 className="text-sm font-medium text-foreground">{EMPTY[kind].title}</h3>
          <Link
            href="/characters"
            onClick={() => rememberLobbyZone(kind === 'world' ? 'world' : 'character')}
            className="mt-5 flex min-h-11 items-center rounded-xl border border-border bg-secondary/50 px-5 text-xs text-primary"
          >
            {EMPTY[kind].go}
          </Link>
        </div>
      )}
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
    </div>
  );
}
