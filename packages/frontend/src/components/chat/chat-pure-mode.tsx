'use client';

import { useEffect } from 'react';
import { useTelegramBackButton } from '@/lib/telegram';
import { useChatPureModeStore } from '@/stores/chat-pure-mode-store';

const HINT_MS = 2600;

/**
 * 对话页挂载时读本机的纯净模式开关；离开时收起菜单，下次进来不会带着展开的顶栏。
 * 菜单叫出时返回键先收菜单（dialog 层优先于页面返回）。
 */
export function useChatPureMode(): boolean {
  const enabled = useChatPureModeStore((state) => state.enabled);
  const summoned = useChatPureModeStore((state) => state.summoned);
  const hydrate = useChatPureModeStore((state) => state.hydrate);
  const setSummoned = useChatPureModeStore((state) => state.setSummoned);

  useEffect(() => {
    hydrate();
    return () => useChatPureModeStore.getState().setSummoned(false);
  }, [hydrate]);

  useTelegramBackButton(enabled && summoned ? () => setSummoned(false) : null, 'dialog');
  return enabled;
}

/** 第一次打开纯净模式时提示一次怎么叫出菜单。 */
export function ChatPureModeHint() {
  const pending = useChatPureModeStore((state) => state.hintPending);
  const dismiss = useChatPureModeStore((state) => state.dismissHint);
  useEffect(() => {
    if (!pending) return;
    const timer = window.setTimeout(dismiss, HINT_MS);
    return () => window.clearTimeout(timer);
  }, [pending, dismiss]);
  if (!pending) return null;
  return (
    <p
      role="status"
      className="pointer-events-none fixed left-1/2 top-[42%] z-40 -translate-x-1/2 whitespace-nowrap rounded-xl border border-border bg-card px-4 py-2.5 text-[13px] text-foreground shadow-[0_8px_24px_rgb(0_0_0/35%)] animate-in fade-in-0 motion-reduce:animate-none"
    >
      轻点屏幕，随时叫出菜单
    </p>
  );
}
