'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { ChatMessage, ExitRelayCardSummary } from '@miniapp/shared';
import { recordExitCardRelayEvent, usePrepareExitCardRelayQuery } from '@/lib/api/growth';
import { isTelegramRuntime } from '@/lib/telegram';

const EXIT_RELAY_DONE_STORAGE_KEY = 'mijing:exit_card_relay_done_v1';
const PREFETCH_MIN_USER_TURNS = 3;
const PREFETCH_MAX_USER_TURNS = 25;

type BackInterceptor = (proceedBack: () => void) => boolean;

let activeBackInterceptor: BackInterceptor | null = null;

/** 在 useChatBack 点击返回时同步调用；返回 true 表示已弹出接力半屏，暂缓默认跳转。 */
export function tryInterceptChatBack(proceedBack: () => void): boolean {
  return activeBackInterceptor ? activeBackInterceptor(proceedBack) : false;
}

function hasLocalRelayDone(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    return Boolean(window.localStorage.getItem(EXIT_RELAY_DONE_STORAGE_KEY));
  } catch {
    return true;
  }
}

function markLocalRelayDone(): void {
  try {
    window.localStorage.setItem(EXIT_RELAY_DONE_STORAGE_KEY, '1');
  } catch {
    // 隐私模式无法落 localStorage 时仍由服务端 user_marks 兜底保证只弹一次。
  }
}

// [EXP: stage3-2026-12-29-exit-card-relay]
export function useExitCardRelay(input: {
  characterId: string;
  messages: readonly ChatMessage[];
  guestChat: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [cards, setCards] = useState<ExitRelayCardSummary[]>([]);
  const proceedBackRef = useRef<(() => void) | null>(null);
  const consumedRef = useRef(false);

  let userTurns = 0;
  for (const msg of input.messages) {
    if (msg.role === 'user') userTurns += 1;
  }

  const canPrefetch =
    !input.guestChat &&
    userTurns >= PREFETCH_MIN_USER_TURNS &&
    userTurns <= PREFETCH_MAX_USER_TURNS &&
    isTelegramRuntime() &&
    !hasLocalRelayDone();

  const query = usePrepareExitCardRelayQuery(input.characterId, canPrefetch);

  const latestRef = useRef({
    userTurns,
    guestChat: input.guestChat,
    prepared: query.data,
  });
  latestRef.current = {
    userTurns,
    guestChat: input.guestChat,
    prepared: query.data,
  };

  useEffect(() => {
    const interceptor: BackInterceptor = (proceedBack) => {
      if (consumedRef.current) return false;
      const { userTurns: turns, guestChat, prepared } = latestRef.current;
      if (guestChat || !prepared?.eligible || !isTelegramRuntime() || hasLocalRelayDone()) {
        return false;
      }
      if (turns < prepared.min_turns || turns > prepared.max_turns) {
        return false;
      }

      consumedRef.current = true;
      markLocalRelayDone();
      void recordExitCardRelayEvent({ action: 'triggered' }).catch(() => {});

      if (prepared.variant === 'treatment' && prepared.cards.length > 0) {
        proceedBackRef.current = proceedBack;
        setCards(prepared.cards);
        setOpen(true);
        return true;
      }
      return false;
    };

    activeBackInterceptor = interceptor;
    return () => {
      if (activeBackInterceptor === interceptor) {
        activeBackInterceptor = null;
      }
    };
  }, []);

  const handleSelectCard = useCallback((targetCharacterId: string) => {
    setOpen(false);
    proceedBackRef.current = null;
    void recordExitCardRelayEvent({
      action: 'clicked_card',
      target_character_id: targetCharacterId,
    }).catch(() => {});
  }, []);

  const handleLeaveToLobby = useCallback(() => {
    setOpen(false);
    const proceed = proceedBackRef.current;
    proceedBackRef.current = null;
    void recordExitCardRelayEvent({ action: 'dismissed' }).catch(() => {});
    proceed?.();
  }, []);

  const handleOpenChange = useCallback((nextOpen: boolean) => {
    if (!nextOpen) {
      setOpen(false);
      proceedBackRef.current = null;
    }
  }, []);

  return {
    open,
    cards,
    onOpenChange: handleOpenChange,
    onSelectCard: handleSelectCard,
    onLeaveToLobby: handleLeaveToLobby,
  };
}
