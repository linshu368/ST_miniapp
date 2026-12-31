'use client';

import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { Loader2 } from 'lucide-react';
import dynamic from 'next/dynamic';
import type { AdvancedChatView } from '@miniapp/shared';
import { ChatSecondaryReadyProvider } from '@/components/chat/chat-entry-readiness';
import { backLabel, ChatPageDrawers, ChatPageNotice } from '@/components/chat/chat-page-content';
import { ChatSplash } from '@/components/chat/chat-splash';
import { copyText } from '@/components/continuations/continuation-share-link';
import type { ChatPageModel } from '@/hooks/use-chat-page';
import { useAdvancedChatViewQuery } from '@/lib/api/advanced-chat';
import { requireAccount } from '@/lib/auth/login-sheet';
import { useChatMods } from '@/components/card-mods/use-chat-mods';
import { playDoneSound, unlockDoneSound } from '@/lib/advanced-chat/done-sound';
import { isEmbeddedTest } from '@/lib/embedded-test';
import { useSelectedEngine } from '@/hooks/use-selected-engine';
import { useAdvancedChatStore } from '@/stores/advanced-chat-store';
import { AdvancedChatHeader } from './advanced-chat-header';
import { AdvancedEngineSheet, AdvancedShortcutSheet } from './advanced-chat-sheets';
import {
  AdvancedGuide,
  AdvancedOpenings,
  CollapseGuideButton,
  GuideCollapsed,
} from './advanced-chat-start';
import { AdvancedComposer, fillAdvancedDraft } from './advanced-composer';
import { AdvancedMessageList, type JumpHandle } from './advanced-message-list';
import { AdvancedChatSettingsSheet } from './advanced-chat-settings';
import { AdvancedStage } from './advanced-stage';
import { DeleteConversationDialog } from './delete-conversation-dialog';
import { RecommendedModelTip } from './recommended-model-tip';
import { useSpendConfirm, type AskBeforeSpend } from './spend-confirm';

/** 多数人不会每次都打开，点了才取这部分代码。 */
const ModSheet = dynamic(() => import('@/components/card-mods/mod-sheet').then((m) => m.ModSheet), {
  ssr: false,
});

/**
 * 大世界卡的对话页。会话、发送、停止、重新生成都沿用简洁模式的 useChatPage，
 * 这里只负责按作者的内容来显示：部件名和层级与春水手机版一致，作者的 CSS 管到哪里见 stage-css.ts。
 */
export function AdvancedChatPage({ model: m }: { model: ChatPageModel }) {
  const e = m.entry;
  const query = useAdvancedChatViewQuery(e.activeSessionId);
  const view = query.data?.view;
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const mods = useChatMods({
    sessionId: e.activeSessionId,
    count: view?.mod_count ?? 0,
    guest: m.guestChat,
  });
  const engine = useSelectedEngine({
    characterId: e.characterId,
    guestChat: m.guestChat,
    enabled: e.enrichReady,
  });
  const spend = useSpendConfirm(engine.credits);
  const unlockSound = useDoneSound(m);
  const jumpRef = useRef<JumpHandle>(null);
  const start = useConversationStart(m, Boolean(view?.guide_html));

  const newConversation = () => {
    m.branch.leaveView();
    m.handoff.clear();
    e.session.openNewConversation();
  };

  return (
    <ChatSecondaryReadyProvider value={e.enrichReady}>
      <AdvancedStage
        // 跟着可视区域走：iOS 弹键盘时 100dvh 不变，整页会被顶上去
        height={m.viewportHeight ? `${m.viewportHeight}px` : '100dvh'}
        customCss={view?.custom_css ?? ''}
        modCss={view?.mod_css}
        origin={view?.origin ?? null}
        backgroundUrl={view?.background_url ?? null}
        backLabel={backLabel(e.session.backHref)}
        onBack={isEmbeddedTest() ? null : m.goBack}
        onClickCapture={unlockSound}
        header={
          <AdvancedChatHeader
            title={view?.title || m.title}
            engineLabel={engine.label}
            leftSlot={start.guideOpen ? <CollapseGuideButton onCollapse={start.collapse} /> : null}
            creating={e.session.createConversation.isPending}
            onOpenEngine={() => {
              if (m.guestChat && !requireAccount('feature')) return;
              setSheet('engine');
            }}
            onNewConversation={newConversation}
            onOpenHistory={() => {
              e.setSessionsLoaded(true);
              e.setSessionsOpen(true);
            }}
          />
        }
        content={
          <ContentArea model={m} view={view} start={start} ask={spend.ask} jumpRef={jumpRef} />
        }
        footer={
          <>
            <ChatPageNotice model={m} />
            {view?.recommended_model && !m.turn.messages.length && !m.guestChat ? (
              <RecommendedModelTip
                characterId={e.characterId}
                modelId={view.recommended_model}
                onOpenEngine={() => setSheet('engine')}
              />
            ) : null}
            <AdvancedComposer
              model={m}
              credits={engine.credits}
              ask={spend.ask}
              mods={mods.button}
              onOpenSettings={() => view && setSheet('settings')}
              onOpenShortcuts={view?.shortcut_commands.length ? () => setSheet('shortcuts') : null}
              onJump={(to) => jumpRef.current?.jump(to)}
              onSearch={() => jumpRef.current?.search()}
            />
          </>
        }
      >
        {start.toast ? (
          <p
            role="status"
            className="pointer-events-none absolute bottom-28 left-1/2 z-10 -translate-x-1/2 whitespace-nowrap rounded-full bg-foreground px-4 py-2 text-[13px] text-background"
          >
            {start.toast}
          </p>
        ) : null}
        <ChatSplash
          backHref={e.session.backHref}
          characterId={e.characterId}
          character={m.character}
          ready={e.session.ready && Boolean(view)}
          error={e.session.entryError ?? (query.isError ? '对话加载失败，请重试' : null)}
          onRetry={() => {
            if (e.session.entryError) e.session.retryEntry();
            void query.refetch();
          }}
        />
      </AdvancedStage>
      <AdvancedChatSheets
        model={m}
        view={view}
        mods={mods}
        sheet={sheet}
        onSheetChange={setSheet}
        onNewConversation={newConversation}
      />
      {spend.dialog}
      <ChatPageDrawers model={m} />
    </ChatSecondaryReadyProvider>
  );
}

type Sheet = 'engine' | 'settings' | 'shortcuts' | 'delete';
function AdvancedChatSheets({
  model: m,
  view,
  mods,
  sheet,
  onSheetChange,
  onNewConversation,
}: {
  model: ChatPageModel;
  view: AdvancedChatView | undefined;
  mods: ReturnType<typeof useChatMods>;
  sheet: Sheet | null;
  onSheetChange: (sheet: Sheet | null) => void;
  onNewConversation: () => void;
}) {
  const { entry: e } = m;
  const close = () => onSheetChange(null);
  return (
    <>
      <AdvancedEngineSheet
        open={sheet === 'engine'}
        onClose={close}
        characterId={e.characterId}
        returnTo={e.session.returnTo}
        generating={m.turn.generating}
        recommendedId={view?.recommended_model ?? ''}
      />
      {view ? (
        <AdvancedChatSettingsSheet
          open={sheet === 'settings'}
          onClose={close}
          model={m}
          view={view}
          onNewConversation={onNewConversation}
          onDeleteConversation={() => onSheetChange('delete')}
        />
      ) : null}
      <DeleteConversationDialog
        open={sheet === 'delete'}
        sessionId={e.activeSessionId}
        onClose={close}
        onDeleted={onNewConversation}
      />
      <AdvancedShortcutSheet
        open={sheet === 'shortcuts'}
        onClose={close}
        shortcuts={view?.shortcut_commands ?? []}
        onPick={(command) => {
          close();
          fillAdvancedDraft(e.draftKey, command);
        }}
      />
      {e.activeSessionId && mods.used ? (
        <ModSheet
          open={mods.open}
          onClose={mods.close}
          chat={{ sessionId: e.activeSessionId, characterId: e.characterId }}
          cardTitle={view?.title || m.title}
          firstTab={mods.firstTab}
          returnTo={e.session.returnTo}
        />
      ) : null}
    </>
  );
}

function ContentArea({
  model: m,
  view,
  start,
  ask,
  jumpRef,
}: {
  model: ChatPageModel;
  view: AdvancedChatView | undefined;
  start: ReturnType<typeof useConversationStart>;
  ask: AskBeforeSpend;
  jumpRef: RefObject<JumpHandle>;
}) {
  const sessionId = m.entry.activeSessionId;
  const started = m.turn.messages.length > 0;
  const body = () => {
    if (!view)
      return (
        <Loader2 className="m-auto size-6 animate-spin text-muted-foreground" aria-label="加载中" />
      );
    if (started)
      return (
        <AdvancedMessageList
          key={`list:${sessionId}`}
          model={m}
          view={view}
          ask={ask}
          onCopy={start.copyFromMessage}
          jumpRef={jumpRef}
        />
      );
    if (view.guide_html) return start.guideOpen ? null : <GuideCollapsed onExpand={start.expand} />;
    return (
      <AdvancedOpenings
        view={view}
        disabled={start.busy}
        onSelect={(content, index) => m.sendContent(content, index)}
      />
    );
  };
  return (
    <>
      {body()}
      {view && start.guideMounted ? (
        <AdvancedGuide
          key={`guide:${sessionId}`}
          html={view.guide_html}
          sessionId={sessionId ?? ''}
          hidden={started}
          copied={start.copied}
          sending={start.busy}
          onCopy={start.copyFromGuide}
          onDismiss={start.dismissCopied}
          onStart={(text) => m.sendContent(text)}
        />
      ) : null}
    </>
  );
}

/** 回复写完响一声。返回的函数挂在整页的点击上：手机只在点击时允许打开声音。 */
function useDoneSound({ turn }: ChatPageModel): () => void {
  const enabled = useAdvancedChatStore((state) => state.prefs.doneSound);
  const wasGenerating = useRef(false);
  const completed =
    turn.lastMessage?.role === 'assistant' && turn.lastMessage.status === 'complete';
  useEffect(() => {
    if (wasGenerating.current && !turn.generating && completed && enabled) playDoneSound();
    wasGenerating.current = turn.generating;
  }, [turn.generating, completed, enabled]);
  return useCallback(() => {
    if (enabled) void unlockDoneSound();
  }, [enabled]);
}

/** 第一句怎么开始：引导页展开还是收起、复制到的开始信息、点开场白。换一段对话就重来。 */
function useConversationStart(m: ChatPageModel, hasGuide: boolean) {
  const sessionId = m.entry.activeSessionId;
  const [state, setState] = useState<{
    sessionId: string | null;
    collapsed: boolean;
    copied: string | null;
  }>({ sessionId, collapsed: false, copied: null });
  const current =
    state.sessionId === sessionId ? state : { sessionId, collapsed: false, copied: null };
  const [toast, setToast] = useState<string | null>(null);
  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 1_600);
    return () => window.clearTimeout(timer);
  }, [toast]);

  // 第一句还没落库时引导页留着（隐藏），发送失败回来填的内容还在
  const guideMounted = hasGuide && !m.history.persisted.length && !current.collapsed;
  const copyFromMessage = useCallback((text: string) => {
    void copyText(text).then((done) => setToast(done ? '已复制' : '复制失败，请长按选择'));
  }, []);
  return {
    guideMounted,
    guideOpen: guideMounted && !m.turn.messages.length,
    busy: m.turn.generating || m.turn.serverBusy || m.branch.creating || !m.entry.session.ready,
    copied: current.copied,
    toast,
    collapse: () => setState({ sessionId, collapsed: true, copied: null }),
    expand: () => setState({ sessionId, collapsed: false, copied: null }),
    copyFromGuide: (text: string) => {
      setState({ ...current, copied: text });
      void copyText(text);
    },
    dismissCopied: () => setState({ ...current, copied: null }),
    copyFromMessage,
  };
}
