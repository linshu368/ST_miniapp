'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';

import { useOnboarding } from '@/hooks/use-onboarding';
import { useHasGuestChat } from '@/lib/auth/session';
import { chatEntryPath } from '@/lib/chat-entry';

/**
 * [EXP: 2026-12-29-direct-room] 实验组新用户首次进入广场时，直接进入落地卡的对话页（只跳一次）。
 *
 * - 仅本地尚无引导缓存的非游客首次打开会走 immediate 拉取，老用户命中 localStorage 零额外请求；
 * - 带 ?continuation= 分享参数、已开始过聊天、或已在广场明显向下浏览（scrollY > 120）时不再打断；
 * - 用 push 携带 source='discover'：对话页顶栏保留「返回发现」，随时可一键退回广场逛其他角色；
 * - 先落盘 directRoomDone 再跳转，返回广场或刷新都不会二次触发。
 */
export function DirectRoomRedirect() {
  const router = useRouter();
  const guestChat = useHasGuestChat();
  const { progress, hydrated, update } = useOnboarding({ immediate: !guestChat });
  const targetId = progress?.directRoomId;
  const pending = Boolean(
    !guestChat &&
    hydrated &&
    targetId &&
    !progress?.directRoomDone &&
    !progress?.started &&
    !progress?.replied
  );

  useEffect(() => {
    if (!pending || !targetId) return;
    update({ directRoomDone: true });
    if (typeof window !== 'undefined') {
      if (new URLSearchParams(window.location.search).has('continuation')) return;
      if (window.scrollY > 120) return;
    }
    router.push(chatEntryPath(targetId, { source: 'discover' }));
  }, [pending, targetId, router, update]);

  return null;
}
