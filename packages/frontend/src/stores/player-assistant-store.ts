'use client';

import { create } from 'zustand';
import {
  PLAYER_ASSISTANT_EARLIER_LOOKBACK_MS,
  type PlayerAssistantPageContext,
} from '@miniapp/shared';
import { accountScope } from '@/lib/auth/session';

const STORAGE_KEY_PREFIX = 'st_miniapp_player_assistant_v1:';
const MAX_PERSISTED_MESSAGES = 120;

export interface PlayerAssistantUiMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  createdAt: number;
}

interface PersistedChatPayload {
  messages: PlayerAssistantUiMessage[];
  lastHandoffMessageId: string | null;
}

function readPersistedChat(scope: string, nowMs: number = Date.now()): PersistedChatPayload {
  if (typeof window === 'undefined' || !scope || scope === 'anonymous') {
    return { messages: [], lastHandoffMessageId: null };
  }
  try {
    const raw = window.localStorage.getItem(`${STORAGE_KEY_PREFIX}${scope}`);
    if (!raw) return { messages: [], lastHandoffMessageId: null };
    const parsed = JSON.parse(raw) as Partial<PersistedChatPayload> | null;
    if (!parsed || !Array.isArray(parsed.messages)) {
      return { messages: [], lastHandoffMessageId: null };
    }
    const valid = parsed.messages
      .filter(
        (m): m is PlayerAssistantUiMessage =>
          Boolean(m) &&
          typeof m.id === 'string' &&
          (m.role === 'user' || m.role === 'assistant') &&
          typeof m.content === 'string' &&
          m.content.trim().length > 0 &&
          typeof m.createdAt === 'number' &&
          Number.isFinite(m.createdAt) &&
          nowMs - m.createdAt <= PLAYER_ASSISTANT_EARLIER_LOOKBACK_MS
      )
      .slice(-MAX_PERSISTED_MESSAGES);
    const lastHandoffMessageId =
      typeof parsed.lastHandoffMessageId === 'string' &&
      valid.some((m) => m.id === parsed.lastHandoffMessageId)
        ? parsed.lastHandoffMessageId
        : null;
    return { messages: valid, lastHandoffMessageId };
  } catch {
    return { messages: [], lastHandoffMessageId: null };
  }
}

function writePersistedChat(
  scope: string | null,
  messages: readonly PlayerAssistantUiMessage[],
  lastHandoffMessageId: string | null,
  nowMs: number = Date.now()
): void {
  const targetScope = scope || accountScope();
  if (typeof window === 'undefined' || !targetScope || targetScope === 'anonymous') return;
  try {
    const key = `${STORAGE_KEY_PREFIX}${targetScope}`;
    const clean = messages
      .filter(
        (m) =>
          m.content.trim().length > 0 && nowMs - m.createdAt <= PLAYER_ASSISTANT_EARLIER_LOOKBACK_MS
      )
      .slice(-MAX_PERSISTED_MESSAGES);
    if (clean.length === 0) {
      window.localStorage.removeItem(key);
      return;
    }
    const payload: PersistedChatPayload = {
      messages: clean,
      lastHandoffMessageId:
        lastHandoffMessageId && clean.some((m) => m.id === lastHandoffMessageId)
          ? lastHandoffMessageId
          : null,
    };
    window.localStorage.setItem(key, JSON.stringify(payload));
  } catch {
    // 隐私模式或存储配额满时静默退回内存态
  }
}

interface PlayerAssistantState {
  open: boolean;
  sourceId: string | null;
  chatContext: PlayerAssistantPageContext | null;
  hiddenSources: Record<string, true>;
  fabHidden: boolean;
  hydratedScope: string | null;
  /** 按账号隔离并带时间戳持久化的助手问答记录（严格不含角色卡私密聊天正文）。 */
  messages: PlayerAssistantUiMessage[];
  /** 最近一次已完成转人工时的末尾消息 ID，避免同轮重复提示且不受历史过期清理影响。 */
  lastHandoffMessageId: string | null;
  openDrawer: () => void;
  closeDrawer: () => void;
  setOpen: (open: boolean) => void;
  setChatContext: (sourceId: string, context: PlayerAssistantPageContext) => void;
  clearChatContext: (sourceId: string) => void;
  setFabHidden: (sourceId: string, hidden: boolean) => void;
  hydrateForCurrentAccount: () => void;
  persistCurrentMessages: () => void;
  setMessages: (
    updater:
      | PlayerAssistantUiMessage[]
      | ((prev: PlayerAssistantUiMessage[]) => PlayerAssistantUiMessage[])
  ) => void;
  markHandoffSubmitted: (messageId: string) => void;
  clearMessages: () => void;
}

/** AI玩法助手全局抽屉开关、按账号持久化的时间阶段对话记录与聊天页只读配置快照。 */
export const usePlayerAssistantStore = create<PlayerAssistantState>((set, get) => ({
  open: false,
  sourceId: null,
  chatContext: null,
  hiddenSources: {},
  fabHidden: false,
  hydratedScope: null,
  messages: [],
  lastHandoffMessageId: null,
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
  hydrateForCurrentAccount: () => {
    const scope = accountScope();
    if (get().hydratedScope === scope) return;
    const restored = readPersistedChat(scope);
    set({
      hydratedScope: scope,
      messages: restored.messages,
      lastHandoffMessageId: restored.lastHandoffMessageId,
    });
  },
  persistCurrentMessages: () => {
    const { hydratedScope, messages, lastHandoffMessageId } = get();
    writePersistedChat(hydratedScope, messages, lastHandoffMessageId);
  },
  setMessages: (updater) =>
    set((state) => ({
      messages: typeof updater === 'function' ? updater(state.messages) : updater,
    })),
  markHandoffSubmitted: (messageId) => {
    set({ lastHandoffMessageId: messageId });
    const { hydratedScope, messages } = get();
    writePersistedChat(hydratedScope, messages, messageId);
  },
  clearMessages: () => {
    const scope = get().hydratedScope || accountScope();
    set({ messages: [], lastHandoffMessageId: null });
    writePersistedChat(scope, [], null);
  },
}));
