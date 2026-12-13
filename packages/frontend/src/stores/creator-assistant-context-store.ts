'use client';

import { create } from 'zustand';
import type { CreatorAssistantPageContext } from '@miniapp/shared';

interface CreatorAssistantContextState {
  sourceId: string | null;
  context: CreatorAssistantPageContext | null;
  syncEnabled: boolean;
  /** 页面自己的面板占着下半屏时（如试聊「改设定」抽屉）先把浮标收起，免得压住输入框 */
  fabHidden: boolean;
  setContext: (sourceId: string, context: CreatorAssistantPageContext) => void;
  clearContext: (sourceId: string) => void;
  setSyncEnabled: (enabled: boolean) => void;
  setFabHidden: (hidden: boolean) => void;
}

export const useCreatorAssistantContextStore = create<CreatorAssistantContextState>((set) => ({
  sourceId: null,
  context: null,
  syncEnabled: true,
  fabHidden: false,
  setContext: (sourceId, context) => set({ sourceId, context }),
  clearContext: (sourceId) =>
    set((state) => (state.sourceId === sourceId ? { sourceId: null, context: null } : state)),
  setSyncEnabled: (syncEnabled) => set({ syncEnabled }),
  setFabHidden: (fabHidden) => set({ fabHidden }),
}));
