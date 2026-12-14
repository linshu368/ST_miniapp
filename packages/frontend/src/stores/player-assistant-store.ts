'use client';

import { create } from 'zustand';
import type { PlayerAssistantPageContext } from '@miniapp/shared';

export interface PlayerAssistantUiMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
}

interface PlayerAssistantState {
  open: boolean;
  sourceId: string | null;
  chatContext: PlayerAssistantPageContext | null;
  hiddenSources: Record<string, true>;
  fabHidden: boolean;
  /** 会话级保留 AI玩法助手聊天记录：转跳人工支持或切页后回来仍可无缝继续与 AI 对话。 */
  messages: PlayerAssistantUiMessage[];
  /** 最近一次已完成转人工时的消息条数，用于避免刚转完回到同条消息重复提示。 */
  lastHandoffAtMessageCount: number | null;
  openDrawer: () => void;
  closeDrawer: () => void;
  setOpen: (open: boolean) => void;
  setChatContext: (sourceId: string, context: PlayerAssistantPageContext) => void;
  clearChatContext: (sourceId: string) => void;
  setFabHidden: (sourceId: string, hidden: boolean) => void;
  setMessages: (
    updater:
      | PlayerAssistantUiMessage[]
      | ((prev: PlayerAssistantUiMessage[]) => PlayerAssistantUiMessage[])
  ) => void;
  markHandoffSubmitted: (messageCount: number) => void;
  clearMessages: () => void;
}

/** AI玩法助手全局抽屉开关、跨页保留的对话记录与聊天页只读配置上下文（严格不存私密聊天正文）。 */
export const usePlayerAssistantStore = create<PlayerAssistantState>((set) => ({
  open: false,
  sourceId: null,
  chatContext: null,
  hiddenSources: {},
  fabHidden: false,
  messages: [],
  lastHandoffAtMessageCount: null,
  openDrawer: () => set({ open: true }),
  closeDrawer: () => set({ open: false }),
  setOpen: (open) => set({ open }),
  setChatContext: (sourceId, chatContext) => set({ sourceId, chatContext }),
  clearChatContext: (sourceId) =>
    set((state) => (state.sourceId === sourceId ? { sourceId: null, chatContext: null } : state)),
  setFabHidden: (sourceId, hidden) =>
    set((state) => {
      const next = { ...state.hiddenSources };
      if (hidden) next[sourceId] = true;
      else delete next[sourceId];
      return { hiddenSources: next, fabHidden: Object.keys(next).length > 0 };
    }),
  setMessages: (updater) =>
    set((state) => ({
      messages: typeof updater === 'function' ? updater(state.messages) : updater,
    })),
  markHandoffSubmitted: (messageCount) => set({ lastHandoffAtMessageCount: messageCount }),
  clearMessages: () => set({ messages: [], lastHandoffAtMessageCount: null }),
}));
