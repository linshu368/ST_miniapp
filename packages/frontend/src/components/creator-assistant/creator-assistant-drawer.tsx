'use client';

import { useState } from 'react';
import { X } from 'lucide-react';
import type { CreatorAssistantPageContext, CreatorAssistantPageKind } from '@miniapp/shared';
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet';
import { useCreatorAssistantManualQuery } from '@/lib/api/creator-assistant';
import { useCreatorAssistantContextStore } from '@/stores/creator-assistant-context-store';
import { assistantPageTopic, CreatorAssistantChat } from './creator-assistant-chat';
import { CreatorAssistantDocViewer } from './creator-assistant-doc-viewer';
import { CreatorAssistantManualTree } from './creator-assistant-manual-tree';

export function CreatorAssistantDrawer({
  open,
  onOpenChange,
  pageKind,
  pathname,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  pageKind: CreatorAssistantPageKind;
  pathname: string;
}) {
  const manualQuery = useCreatorAssistantManualQuery(open);
  const storeContext = useCreatorAssistantContextStore((s) => s.context);
  const [docHistory, setDocHistory] = useState<Array<{ path: string; title?: string }>>([]);

  const currentDoc = docHistory[docHistory.length - 1] ?? null;
  const effectiveContext: CreatorAssistantPageContext =
    storeContext && storeContext.page === pageKind ? storeContext : { page: pageKind, pathname };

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
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="/creator-assistant-avatar.jpg"
                alt="写卡助手"
                className="size-10 shrink-0 rounded-full border border-primary/60 object-cover"
              />
              <div className="min-w-0 flex-1">
                <SheetTitle className="text-[15px] font-bold text-foreground">
                  {manualQuery.data?.assistant_name || '写卡助手'}
                </SheetTitle>
                <SheetDescription className="text-[11.5px] text-muted-foreground">
                  {assistantPageTopic(pageKind) === 'world'
                    ? '大世界卡怎么做、怎么发布，随时问'
                    : assistantPageTopic(pageKind) === 'mod'
                      ? 'MOD 是什么、怎么用，随时问'
                      : '写卡规则、状态栏、试聊、创作者权益随时问'}
                </SheetDescription>
              </div>
              <button
                type="button"
                aria-label="关闭写卡助手"
                onClick={() => handleOpenChange(false)}
                className="flex size-9 shrink-0 items-center justify-center rounded-full text-muted-foreground active:bg-secondary"
              >
                <X className="size-5" />
              </button>
            </div>
          </div>

          <CreatorAssistantManualTree
            tree={manualQuery.data}
            loading={manualQuery.isPending}
            error={manualQuery.isError}
            onRetry={() => void manualQuery.refetch()}
            onSelectDoc={openDoc}
          />

          <CreatorAssistantChat
            welcomeMessage={manualQuery.data?.welcome_message}
            escalationNotice={manualQuery.data?.escalation_notice}
            effectiveContext={effectiveContext}
            onOpenDoc={openDoc}
            onCloseDrawer={() => handleOpenChange(false)}
          />

          {currentDoc ? (
            <CreatorAssistantDocViewer
              docPath={currentDoc.path}
              fallbackTitle={currentDoc.title}
              onBack={goBackDoc}
              onNavigateDoc={(nextPath) => openDoc(nextPath)}
            />
          ) : null}
        </div>
      </SheetContent>
    </Sheet>
  );
}
