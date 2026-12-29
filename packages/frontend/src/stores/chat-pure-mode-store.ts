'use client';

import { create } from 'zustand';
import { recordEngineeringEvent } from '@/lib/perf/grafana';
import { trackInstantInteraction } from '@/lib/perf/action-tracker';

const STORAGE_KEY = 'st_miniapp_chat_pure_mode';
const HINT_KEY = 'st_miniapp_chat_pure_mode_hint_seen';

interface ChatPureModeState {
  /** 对话页纯净模式；本机记住，所有对话通用 */
  enabled: boolean;
  /** 纯净时轻点屏幕临时叫出的菜单；不持久化，离开对话页即复位 */
  summoned: boolean;
  /** 刚打开纯净模式且是第一次，对话页据此提示一次怎么叫出菜单 */
  hintPending: boolean;
  hydrate: () => void;
  setEnabled: (enabled: boolean) => void;
  setSummoned: (summoned: boolean) => void;
  dismissHint: () => void;
}

function readFlag(key: string): boolean {
  try {
    return window.localStorage.getItem(key) === '1';
  } catch {
    return false;
  }
}

function writeFlag(key: string, value: boolean): void {
  try {
    if (value) window.localStorage.setItem(key, '1');
    else window.localStorage.removeItem(key);
  } catch {
    // 写不进去只影响下次打开。
  }
}

export const useChatPureModeStore = create<ChatPureModeState>((set, get) => ({
  enabled: false,
  summoned: false,
  hintPending: false,
  hydrate: () => {
    const enabled = readFlag(STORAGE_KEY);
    if (enabled !== get().enabled) set({ enabled });
  },
  setEnabled: (enabled) => {
    if (enabled === get().enabled) return;
    const hintPending = enabled && !readFlag(HINT_KEY);
    if (hintPending) writeFlag(HINT_KEY, true);
    set({ enabled, summoned: false, hintPending });
    writeFlag(STORAGE_KEY, enabled);
    recordEngineeringEvent('chat.pure_mode', { pure_mode: enabled ? 'on' : 'off' });
    trackInstantInteraction('chat_pure_mode_toggle', '/chat/:id');
  },
  setSummoned: (summoned) => {
    if (summoned !== get().summoned) set({ summoned });
  },
  dismissHint: () => set({ hintPending: false }),
}));

/** 纯净且没叫出菜单：顶栏、工具、状态入口都收着 */
export function usePureChromeHidden(): boolean {
  return useChatPureModeStore((state) => state.enabled && !state.summoned);
}
