'use client';

import { create } from 'zustand';

/**
 * [EXP: stage4-2026-12-29-in-chat-checkout] 聊天室内原位一键续聊抽屉状态。
 */
export interface InChatCheckoutPayload {
  returnTo: string;
  requiredCredits?: number;
  fallbackHref: string;
}

interface InChatCheckoutState {
  open: boolean;
  hasOpened: boolean;
  returnTo: string | null;
  requiredCredits: number | undefined;
  fallbackHref: string | null;
  openSheet: (payload: InChatCheckoutPayload) => void;
  closeSheet: () => void;
}

export const useInChatCheckoutStore = create<InChatCheckoutState>((set) => ({
  open: false,
  hasOpened: false,
  returnTo: null,
  requiredCredits: undefined,
  fallbackHref: null,
  openSheet: (payload) =>
    set({
      open: true,
      hasOpened: true,
      returnTo: payload.returnTo,
      requiredCredits: payload.requiredCredits,
      fallbackHref: payload.fallbackHref,
    }),
  closeSheet: () => set({ open: false }),
}));
