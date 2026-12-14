'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { X } from 'lucide-react';
import type { PlayerAssistantPageContext, PlayerAssistantPageKind } from '@miniapp/shared';
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet';
import { CreatorAssistantDocViewer } from '@/components/creator-assistant/creator-assistant-doc-viewer';
import { CreatorAssistantManualTree } from '@/components/creator-assistant/creator-assistant-manual-tree';
import {
  playerAssistantAssetUrl,
  usePlayerAssistantDocQuery,
  usePlayerAssistantManualQuery,
} from '@/lib/api/player-assistant';
import { useTelegramBackButton } from '@/lib/telegram';
import { usePlayerAssistantStore } from '@/stores/player-assistant-store';
import { PlayerAssistantAvatar } from './player-assistant-avatar';
import { PlayerAssistantChat } from './player-assistant-chat';

export function PlayerAssistantDrawer({
  open,
  onOpenChange,
  pageKind,
  pathname,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  pageKind: PlayerAssistantPageKind;
  pathname: string;
}) {
  const router = useRouter();
  const manualQuery = usePlayerAssistantManualQuery(open);
  const chatContext = usePlayerAssistantStore((s) => s.chatContext);
  const [docHistory, setDocHistory] = useState<Array<{ path: string; title?: string }>>([]);

  const currentDoc = docHistory[docHistory.length - 1] ?? null;
  const effectiveContext: PlayerAssistantPageContext =
    pageKind === 'chat' && chatContext && chatContext.page === 'chat'
      ? chatContext
      : { page: pageKind, pathname };

  const openDoc = (path: string, title?: string) => {
    setDocHistory((prev) => [...prev, { path, title }]);
  };

  const goBackDoc = () => {
    setDocHistory((prev) => prev.slice(0, -1));
  };

  const handleOpenChange = (next: boolean) => {
    if (!next) setDocHistory([]);
    onOpenChange(next);
  };

  useTelegramBackButton(
    open ? () => (currentDoc ? goBackDoc() : handleOpenChange(false)) : null,
    'dialog'
  );

  const handleGoSupport = () => {
    handleOpenChange(false);
    if (pageKind !== 'support') {
      router.push('/profile/support?from=assistant');
    }
  };

  return (
    <Sheet open={open} onOpenChange={handleOpenChange}>
      <SheetContent
        side="bottom"
        className="mx-auto flex h-[86dvh] max-w-lg flex-col overflow-hidden rounded-t-3xl border-border bg-popover p-0"
      >
        <div className="relative flex min-h-0 flex-1 flex-col">
          <div className="shrink-0 px-4 pt-3">
            <div className="mx-auto mb-2.5 h-1 w-10 rounded-full bg-border" aria-hidden />
            <div className="flex items-center gap-2.5 border-b border-border pb-2.5">
              <PlayerAssistantAvatar className="size-10 shrink-0 rounded-full border border-primary/50" />
              <div className="min-w-0 flex-1">
                <SheetTitle className="text-[15px] font-bold text-foreground">
                  {manualQuery.data?.assistant_name || 'AI玩法助手'}
                </SheetTitle>
                <SheetDescription className="text-[11.5px] text-muted-foreground">
                  聊天玩法、自定义调教、模型引擎与权益随时问
                </SheetDescription>
              </div>
              <button
                type="button"
                aria-label="关闭AI玩法助手"
                onClick={() => handleOpenChange(false)}
                className="flex size-9 shrink-0 items-center justify-center rounded-full text-muted-foreground active:bg-secondary"
              >
                <X className="size-5" />
              </button>
            </div>
          </div>

          <CreatorAssistantManualTree
            tree={manualQuery.data}
            fallbackTitle="秘境玩家游玩手册"
            loading={manualQuery.isPending}
            error={manualQuery.isError}
            onRetry={() => void manualQuery.refetch()}
            onSelectDoc={openDoc}
          />

          <PlayerAssistantChat
            welcomeMessage={manualQuery.data?.welcome_message}
            effectiveContext={effectiveContext}
            onOpenDoc={openDoc}
            onGoSupport={handleGoSupport}
          />

          {currentDoc ? (
            <CreatorAssistantDocViewer
              docPath={currentDoc.path}
              fallbackTitle={currentDoc.title}
              onBack={goBackDoc}
              onNavigateDoc={(nextPath) => openDoc(nextPath)}
              useDocQuery={usePlayerAssistantDocQuery}
              assetUrlBuilder={playerAssistantAssetUrl}
            />
          ) : null}
        </div>
      </SheetContent>
    </Sheet>
  );
}
