'use client';

import { lazy, Suspense, useEffect } from 'react';
import { usePathname } from 'next/navigation';
import { useIsGuest, useProductAuth } from '@/lib/auth/session';
import { useChatPureModeStore } from '@/stores/chat-pure-mode-store';
import { usePlayerAssistantStore } from '@/stores/player-assistant-store';
import { resolvePlayerAssistantPage } from './route-scope';

const PlayerAssistantFab = lazy(() =>
  import('./player-assistant-fab').then((m) => ({ default: m.PlayerAssistantFab }))
);
const PlayerAssistantDrawer = lazy(() =>
  import('./player-assistant-drawer').then((m) => ({ default: m.PlayerAssistantDrawer }))
);

/**
 * AI玩法助手全局挂载点：
 * - 仅在发现大厅（/characters）、对话列表（/chats）与我的（/profile）展示可贴边悬浮球；
 * - 聊天页（/chat/[characterId]）绝不渲染悬浮球，只由工具箱与顶栏按钮唤起抽屉，且纯净模式下自动收起；
 * - 创作页与其他无关路由返回 null，零首屏开销。
 */
export function PlayerAssistantHost() {
  const pathname = usePathname();
  const guest = useIsGuest();
  const session = useProductAuth((s) => s.session);
  const open = usePlayerAssistantStore((s) => s.open);
  const setOpen = usePlayerAssistantStore((s) => s.setOpen);
  const fabHidden = usePlayerAssistantStore((s) => s.fabHidden);
  const hydrateForCurrentAccount = usePlayerAssistantStore((s) => s.hydrateForCurrentAccount);
  const pureEnabled = useChatPureModeStore((s) => s.enabled);

  useEffect(() => {
    if (!guest) hydrateForCurrentAccount();
  }, [guest, session, hydrateForCurrentAccount]);

  const route = guest ? null : resolvePlayerAssistantPage(pathname);

  useEffect(() => {
    if ((!route || (route.page === 'chat' && pureEnabled)) && open) {
      setOpen(false);
    }
  }, [route, pureEnabled, open, setOpen]);

  if (!route || !pathname) return null;

  return (
    <Suspense fallback={null}>
      {route.showFab && !fabHidden ? (
        <PlayerAssistantFab open={open} onOpen={() => setOpen(true)} />
      ) : null}
      {open ? (
        <PlayerAssistantDrawer
          open={open}
          onOpenChange={setOpen}
          pageKind={route.page}
          pathname={pathname}
        />
      ) : null}
    </Suspense>
  );
}
