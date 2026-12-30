'use client';

import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import type { LobbySort } from '@miniapp/shared';

import {
  hasSeenWorldZone,
  readLobbyZone,
  rememberLobbyZone,
  type LobbyZone,
} from '@/lib/lobby-zone';

/** 离开一个分区时的样子；切回来原样接上，不用重新翻 */
interface ZoneView {
  sort: LobbySort;
  category: string | null;
  tailRequested: boolean;
  manualBatchChanged: boolean;
  renderLimit: number;
  scrollY: number;
}

export function useLobbyZone() {
  const [zone, setZone] = useState(readLobbyZone);
  const [showWorldNew, setShowWorldNew] = useState(() => !hasSeenWorldZone());
  const views = useRef<Partial<Record<LobbyZone, ZoneView>>>({});
  const nextScrollY = useRef<number | null>(null);

  useLayoutEffect(() => {
    if (nextScrollY.current === null) return;
    window.scrollTo({ top: nextScrollY.current, left: 0, behavior: 'auto' });
    nextScrollY.current = null;
  }, [zone]);

  /** 切过去并返回那个分区上次的样子；没去过就是 undefined */
  const enter = useCallback(
    (next: LobbyZone, leaving: ZoneView): ZoneView | undefined => {
      views.current[zone] = leaving;
      const view = views.current[next];
      nextScrollY.current = view?.scrollY ?? 0;
      rememberLobbyZone(next);
      if (next === 'world') setShowWorldNew(false);
      setZone(next);
      return view;
    },
    [zone]
  );

  return { zone, showWorldNew, enter };
}
