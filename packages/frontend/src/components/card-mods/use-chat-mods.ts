'use client';

import { useEffect, useState } from 'react';
import { readLocal, writeLocal } from '@/components/advanced-editor/local-settings';
import type { ModsButton } from '@/components/advanced-chat/advanced-composer';
import { requireAccount } from '@/lib/auth/login-sheet';
import type { ModTab } from './mod-sheet';
import { clearWaitingModSheet, isModSheetWaiting } from './paths';

const SEEN_KEY = 'card-mods:seen';

/** 对话页的 MOD 按钮和弹层开关。做完 MOD 回来接着打开弹层，停在「已拥有」。 */
export function useChatMods({
  sessionId,
  count,
  guest,
}: {
  sessionId: string | null;
  count: number;
  guest: boolean;
}) {
  const [firstTab, setFirstTab] = useState<ModTab | null>(() =>
    isModSheetWaiting(sessionId) ? 'owned' : null
  );
  /** 打开过就一直留着，收起时才有动画 */
  const [used, setUsed] = useState(firstTab !== null);
  const [isNew, setIsNew] = useState(false);
  useEffect(() => {
    clearWaitingModSheet();
    setIsNew(readLocal(SEEN_KEY) === null);
  }, []);
  const button: ModsButton = {
    count,
    isNew,
    onOpen: () => {
      if (guest && !requireAccount('feature')) return;
      writeLocal(SEEN_KEY, '1');
      setIsNew(false);
      setUsed(true);
      setFirstTab(count ? 'active' : 'market');
    },
  };
  return {
    button,
    used,
    open: firstTab !== null,
    // 收起动画里还要画着原来那一页
    firstTab: firstTab ?? 'market',
    close: () => setFirstTab(null),
  };
}
