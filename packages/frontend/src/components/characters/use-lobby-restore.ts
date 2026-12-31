'use client';

import { useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import type { CharacterSummary } from '@miniapp/shared';

import { clearLobbyReturnSnapshot, type LobbyReturnSnapshot } from '@/lib/lobby-return';
import { clampScrollY, findLobbyCardElement } from './lobby-gallery-utils';

const RESTORE_DEADLINE_MS = 1600;

/** 从对话返回大厅：回到离开时那张卡的位置，并在图片和布局稳定前扶住它。 */
export function useLobbyRestore({
  restoreSnapshot,
  isRestoring,
  setIsRestoring,
  characters,
  isLoading,
  isError,
  manualBatchChanged,
}: {
  restoreSnapshot: LobbyReturnSnapshot | null;
  isRestoring: boolean;
  setIsRestoring: (value: boolean) => void;
  characters: readonly CharacterSummary[];
  isLoading: boolean;
  isError: boolean;
  manualBatchChanged: boolean;
}) {
  const restoredAnchorIdRef = useRef<string | null>(null);
  const finishRestore = useCallback(() => {
    clearLobbyReturnSnapshot();
    setIsRestoring(false);
  }, [setIsRestoring]);

  const restoreFromSnapshot = useCallback(
    (allowScrollFallback: boolean): boolean => {
      if (!restoreSnapshot || typeof window === 'undefined') return false;

      const candidateIds = [
        restoreSnapshot.anchorCharacterId,
        ...restoreSnapshot.neighborCharacterIds,
      ];
      for (const id of candidateIds) {
        const element = findLobbyCardElement(id);
        // The selected ID may already be in the resolved list before its card is mounted.
        // Give the real anchor a chance before falling back to a neighbour or a scroll offset.
        if (!element) {
          if (!allowScrollFallback && characters.some((card) => card.id === id)) return false;
          continue;
        }
        const rect = element.getBoundingClientRect();
        window.scrollTo({
          top: clampScrollY(window.scrollY + rect.top - restoreSnapshot.anchorViewportTop),
          left: 0,
          behavior: 'auto',
        });
        restoredAnchorIdRef.current = id;
        finishRestore();
        return true;
      }

      if (allowScrollFallback || characters.length > 0 || isError) {
        restoredAnchorIdRef.current = null;
        window.scrollTo({ top: clampScrollY(restoreSnapshot.scrollY), left: 0, behavior: 'auto' });
        finishRestore();
        return true;
      }

      return false;
    },
    [characters, finishRestore, isError, restoreSnapshot]
  );

  useLayoutEffect(() => {
    if (!isRestoring || isLoading) return;
    restoreFromSnapshot(false);
  }, [isLoading, isRestoring, restoreFromSnapshot]);

  useEffect(() => {
    if (!isRestoring || isLoading) return;
    const timer = window.setTimeout(() => {
      restoreFromSnapshot(true);
    }, RESTORE_DEADLINE_MS);
    return () => window.clearTimeout(timer);
  }, [isRestoring, isLoading, restoreFromSnapshot]);

  useSteadyAnchor({
    active: restoreSnapshot !== null && !isRestoring && !manualBatchChanged,
    anchorIdRef: restoredAnchorIdRef,
    viewportTop: restoreSnapshot?.anchorViewportTop ?? 0,
  });

  const cancelRestore = useCallback(() => {
    if (!isRestoring) return;
    finishRestore();
  }, [finishRestore, isRestoring]);
  return cancelRestore;
}

function useSteadyAnchor({
  active,
  anchorIdRef,
  viewportTop,
}: {
  active: boolean;
  anchorIdRef: { current: string | null };
  viewportTop: number;
}) {
  // The card can move *after* the first correct scroll: offscreen rows replace their
  // intrinsic estimates or Next restores the document scroll.
  // Keep the already visible anchor steady through those layout changes, never through user input.
  useLayoutEffect(() => {
    const id = anchorIdRef.current;
    if (!active || !id) return;
    const anchor = findLobbyCardElement(id);
    if (!anchor) return;
    let frame = 0;
    let stopped = false;
    const align = () => {
      frame = 0;
      if (stopped || !anchor.isConnected) return;
      const top = clampScrollY(window.scrollY + anchor.getBoundingClientRect().top - viewportTop);
      if (Math.abs(top - window.scrollY) > 1) window.scrollTo({ top, behavior: 'instant' });
    };
    const schedule = () => {
      if (!stopped && !frame) frame = window.requestAnimationFrame(align);
    };
    const observer =
      typeof ResizeObserver !== 'undefined' ? new ResizeObserver(schedule) : undefined;
    observer?.observe(document.body);
    if (anchor.parentElement) observer?.observe(anchor.parentElement);
    const inputEvents = ['pointerdown', 'touchstart', 'wheel', 'keydown'] as const;
    const stop = () => {
      if (stopped) return;
      stopped = true;
      observer?.disconnect();
      window.cancelAnimationFrame(frame);
      window.clearTimeout(deadline);
      window.removeEventListener('scroll', schedule);
      document.removeEventListener('load', schedule, true);
      document.removeEventListener('contentvisibilityautostatechange', schedule, true);
      for (const type of inputEvents) window.removeEventListener(type, stop, true);
    };
    const deadline = window.setTimeout(stop, RESTORE_DEADLINE_MS);
    for (const type of inputEvents)
      window.addEventListener(type, stop, { capture: true, passive: true });
    window.addEventListener('scroll', schedule, { passive: true });
    document.addEventListener('load', schedule, true);
    document.addEventListener('contentvisibilityautostatechange', schedule, true);
    schedule();
    return stop;
  }, [active, anchorIdRef, viewportTop]);
}
