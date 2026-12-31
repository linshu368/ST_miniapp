'use client';

import { useCallback, useEffect, useRef } from 'react';
import type { CharacterSummary, LobbySort } from '@miniapp/shared';

import type { LobbyZone } from '@/lib/lobby-zone';
import {
  createLobbyReturnSnapshot,
  saveLobbyReturnSnapshot,
  type LobbyReturnSnapshot,
} from '@/lib/lobby-return';
import { findLobbyCardElement, neighborIds } from './lobby-gallery-utils';

interface LobbyPlace {
  zone: LobbyZone;
  sort: LobbySort;
  category: string | null;
  query: string;
  characters: readonly CharacterSummary[];
  /** 看的是公共首屏时才有 */
  publicHead: LobbyReturnSnapshot['publicHead'];
  recommendationBatchId: string | null | undefined;
}

/** 离那个高度最近的卡，用来当还原时的参照 */
function cardNear(documentTop: number): string | undefined {
  let nearest: string | undefined;
  let distance = Infinity;
  for (const card of document.querySelectorAll<HTMLElement>('[data-lobby-character-id]')) {
    const away = Math.abs(card.getBoundingClientRect().top + window.scrollY - documentTop);
    if (away >= distance) continue;
    distance = away;
    nearest = card.dataset.lobbyCharacterId;
  }
  return nearest;
}

/**
 * 大厅看到哪了：进对话前存一份，每个排序标签也各记一份，切回来接着看。
 * 排序标签会跟着列表滚走，要换标签得先回到顶部，所以标签记的是翻到过的最远处，不是切走那一刻的位置。
 */
export function useLobbyPlaces(place: LobbyPlace) {
  const { zone, sort, category, query, recommendationBatchId } = place;
  const latest = useRef(place);
  latest.current = place;
  const searching = Boolean(query.trim());
  const saved = useRef(new Map<string, LobbyReturnSnapshot | null>());
  const furthest = useRef(new Map<string, number>());
  const tabKey = (value: LobbySort) => [zone, category, value].join('/');
  // 换一批之后是另一份列表，从头记
  const listKey = `${tabKey(sort)}/${recommendationBatchId ?? ''}`;

  useEffect(() => {
    if (searching) return;
    const onScroll = () => {
      const seen = furthest.current.get(listKey) ?? 0;
      if (window.scrollY > seen) furthest.current.set(listKey, window.scrollY);
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, [listKey, searching]);

  const describe = useCallback((characterId: string, scrollY: number) => {
    const { characters, zone: _zone, ...rest } = latest.current;
    const loadedCharacterIds = characters.map((character) => character.id);
    const top = findLobbyCardElement(characterId)?.getBoundingClientRect().top;
    return {
      ...rest,
      anchorCharacterId: characterId,
      neighborCharacterIds: neighborIds(loadedCharacterIds, characterId),
      loadedCharacterIds,
      anchorViewportTop: top === undefined ? 0 : top + window.scrollY - scrollY,
      scrollY,
      viewportWidth: window.innerWidth,
    };
  }, []);

  const rememberForReturn = useCallback(
    (characterId: string) => saveLobbyReturnSnapshot(describe(characterId, window.scrollY)),
    [describe]
  );

  /** 记下当前标签翻到哪，返回要去的标签上次翻到哪；没翻过一屏的从头看 */
  const switchTab = (next: LobbySort): LobbyReturnSnapshot | null => {
    if (searching) return null;
    const scrollY = furthest.current.get(listKey) ?? 0;
    const anchor = scrollY >= window.innerHeight ? cardNear(scrollY) : undefined;
    saved.current.set(
      tabKey(sort),
      anchor ? createLobbyReturnSnapshot(describe(anchor, scrollY)) : null
    );
    return saved.current.get(tabKey(next)) ?? null;
  };

  return { rememberForReturn, switchTab };
}
