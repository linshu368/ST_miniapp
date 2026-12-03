'use client';

import { accountScope } from '@/lib/auth/session';

import { create } from 'zustand';

import { DEFAULT_USER_DISPLAY_NAME } from '@miniapp/shared';

import { getTelegramDefaultDisplayName, getTelegramPhotoUrl } from '@/lib/telegram/user';
import { DEFAULT_USER_AVATAR_URL } from '@/lib/user-avatar';

// 「我的」页显示名:用户在 profile 页的自定义 > Telegram first_name/username > DEFAULT_USER_DISPLAY_NAME
// 持久化:localStorage,key = 'st_miniapp_display_name'
// 故事里的 {{user}} 另用 storyName:回复偏好里的名字 > Telegram 名,与服务端 resolveStoryName 同口径。

const STORAGE_KEY = 'st_miniapp_display_name';

interface UserProfileState {
  /** 当前生效的显示名(已结合 localStorage 覆盖 + telegram 默认) */
  displayName: string;
  /** Telegram 原始头像 URL。用户没有头像或客户端不返回时为空。 */
  photoUrl?: string;
  /** 是否用户手动设置过(true=覆盖了默认,false=跟随 telegram 默认) */
  hasCustomName: boolean;
  /** 故事里称呼玩家的名字(markdown 的 {{user}});服务端偏好到达前先用 Telegram 名 */
  storyName: string;
  /** generation-config 返回后调用;null 表示没填,回落 Telegram 名 */
  applyStoryName: (next: string | null | undefined) => void;
  /** 客户端首次进入页面时调用,从 telegram + localStorage 恢复状态 */
  hydrate: () => void;
  /** 用户在 profile 页改名时调用。空字符串 → 清除自定义,回退到 telegram 默认 */
  setDisplayName: (next: string) => void;
  /** 服务端 settings 返回后调用。null 表示继续使用本地/Telegram fallback */
  applyServerDisplayName: (next: string | null) => void;
  /** 服务端已按 custom > Telegram > default 解析出的有效头像。 */
  applyServerPhotoUrl: (next: string) => void;
}

function readOverride(): string | undefined {
  if (typeof window === 'undefined') return undefined;
  try {
    const value = window.localStorage.getItem(`${STORAGE_KEY}:${accountScope()}`);
    return value && value.trim().length > 0 ? value : undefined;
  } catch {
    return undefined;
  }
}

function writeOverride(value: string | undefined): void {
  if (typeof window === 'undefined') return;
  try {
    if (value && value.trim().length > 0) {
      window.localStorage.setItem(`${STORAGE_KEY}:${accountScope()}`, value);
    } else {
      window.localStorage.removeItem(`${STORAGE_KEY}:${accountScope()}`);
    }
  } catch {
    // 隐私模式 / quota 满 等场景静默失败,内存态仍然生效
  }
}

export const useUserProfileStore = create<UserProfileState>((set) => ({
  displayName: DEFAULT_USER_DISPLAY_NAME,
  photoUrl: DEFAULT_USER_AVATAR_URL,
  hasCustomName: false,
  storyName: DEFAULT_USER_DISPLAY_NAME,
  hydrate: () => {
    if (typeof window === 'undefined') return;
    const override = readOverride();
    const fallback = getTelegramDefaultDisplayName();
    set((state) => ({
      displayName: override ?? fallback,
      photoUrl: getTelegramPhotoUrl() ?? DEFAULT_USER_AVATAR_URL,
      hasCustomName: !!override,
      // 偏好已先到时不覆盖
      storyName: state.storyName === DEFAULT_USER_DISPLAY_NAME ? fallback : state.storyName,
    }));
  },
  applyStoryName: (next) => {
    set({ storyName: next?.trim() || getTelegramDefaultDisplayName() });
  },
  setDisplayName: (next) => {
    const trimmed = next.trim();
    if (trimmed.length === 0) {
      // 清除自定义,回到 telegram 默认
      writeOverride(undefined);
      set({ displayName: getTelegramDefaultDisplayName(), hasCustomName: false });
    } else {
      writeOverride(trimmed);
      set({ displayName: trimmed, hasCustomName: true });
    }
  },
  applyServerDisplayName: (next) => {
    const normalized = next?.trim();
    if (normalized) {
      writeOverride(normalized);
      set({ displayName: normalized, hasCustomName: true });
      return;
    }

    const fallback = readOverride() ?? getTelegramDefaultDisplayName();
    set({ displayName: fallback, hasCustomName: !!readOverride() });
  },
  applyServerPhotoUrl: (next) => {
    set({ photoUrl: next.trim() || DEFAULT_USER_AVATAR_URL });
  },
}));
