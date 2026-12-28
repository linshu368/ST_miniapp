'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { ChevronLeft, Loader2 } from 'lucide-react';
import type { AdvancedChatView } from '@miniapp/shared';
import { ChatSecondaryReadyProvider } from '@/components/chat/chat-entry-readiness';
import { backLabel, ChatPageDrawers, ChatPageNotice } from '@/components/chat/chat-page-content';
import { ChatSplash } from '@/components/chat/chat-splash';
import { copyText } from '@/components/continuations/continuation-share-link';
import type { ChatPageModel } from '@/hooks/use-chat-page';
import { useAdvancedChatViewQuery } from '@/lib/api/advanced-chat';
import { scopeAdvancedCss } from '@/lib/advanced-chat/scope-css';
import { playDoneSound, unlockDoneSound } from '@/lib/advanced-chat/done-sound';
import { useSelectedEngine } from '@/hooks/use-selected-engine';
import { useAdvancedChatStore } from '@/stores/advanced-chat-store';
import { AdvancedChatHeader } from './advanced-chat-header';
import {
  AdvancedEngineSheet,
  AdvancedMemorySheet,
  AdvancedShortcutSheet,
} from './advanced-chat-sheets';
import {
  AdvancedGuide,
  AdvancedOpenings,
  CollapseGuideButton,
  GuideCollapsed,
} from './advanced-chat-start';
import { AdvancedComposer, fillAdvancedDraft } from './advanced-composer';
import { AdvancedMessageList } from './advanced-message-list';
import { AdvancedChatSettingsSheet } from './advanced-chat-settings';
import { DeleteConversationDialog } from './delete-conversation-dialog';
import { useSpendConfirm, type AskBeforeSpend } from './spend-confirm';

/**
 * 高级卡的对话页。会话、发送、停止、重新生成都沿用简洁模式的 useChatPage，
 * 这里只负责按作者的内容来显示：部件名和层级与春水手机版一致，作者的 CSS 能改到整页。
 */
export function AdvancedChatPage({ model: m }: { model: ChatPageModel }) {
  const e = m.entry;
  const query = useAdvancedChatViewQuery(e.activeSessionId);
  const view = query.data?.view;
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const engine = useSelectedEngine({
    characterId: e.characterId,
    guestChat: m.guestChat,
    enabled: e.enrichReady,
  });
  const spend = useSpendConfirm(engine.credits);
  const unlockSound = useDoneSound(m);
  const start = useConversationStart(m, Boolean(view?.guide_html));
  const css = useMemo(
    () => scopeAdvancedCss(view?.custom_css ?? '', { scope: '#advanced-chat' }),
    [view?.custom_css]
  );
  const style = useRootStyle(m.viewportHeight, view?.background_url ?? null);

  const showQuestions = !start.guideOpen && m.turn.messages.length < 3;

  const newConversation = () => {
    m.branch.leaveView();
    m.handoff.clear();
    e.session.openNewConversation();
  };

  return (
    <ChatSecondaryReadyProvider value={e.enrichReady}>
      <div
        className="relative overflow-hidden bg-background text-foreground"
        style={style}
        onClickCapture={unlockSound}
      >
        {/* 单独一层：作者的内容层级再高也盖不住返回键和我们的弹窗 */}
        <div className="absolute inset-0 isolate z-0">
          {css ? <style>{css}</style> : null}
          <div
            id="advanced-chat"
            className="flex h-full flex-col bg-[image:var(--advanced-background)] bg-cover bg-center"
          >
            <div className="bd-immersive bd-immersive-active relative flex min-h-0 flex-1 flex-col">
              <AdvancedChatHeader
                model={m}
                title={view?.title || m.title}
                engineLabel={engine.label}
                leftSlot={
                  start.guideOpen ? <CollapseGuideButton onCollapse={start.collapse} /> : null
                }
                onOpenEngine={() => setSheet('engine')}
                onNewConversation={newConversation}
              />
              <ContentArea model={m} view={view} start={start} ask={spend.ask} />
            </div>
            <ChatPageNotice model={m} />
            <AdvancedComposer
              model={m}
              credits={engine.credits}
              ask={spend.ask}
              questions={showQuestions ? (view?.suggested_questions ?? []) : []}
              onOpenSettings={() => view && setSheet('settings')}
              onOpenMemory={() => setSheet('memory')}
              onOpenShortcuts={view?.shortcut_commands.length ? () => setSheet('shortcuts') : null}
            />
          </div>
        </div>
        <button
          type="button"
          aria-label={backLabel(e.session.backHref)}
          onClick={m.goBack}
          className="absolute left-1 top-[calc(env(safe-area-inset-top)+0.375rem)] z-10 flex size-11 items-center justify-center rounded-full active:scale-95"
        >
          <span className="flex size-9 items-center justify-center rounded-full bg-background/60">
            <ChevronLeft className="size-5" strokeWidth={2.2} aria-hidden />
          </span>
        </button>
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
      </div>
      <AdvancedChatSheets
        model={m}
        view={view}
        sheet={sheet}
        onSheetChange={setSheet}
        onNewConversation={newConversation}
      />
      {spend.dialog}
      <ChatPageDrawers model={m} />
    </ChatSecondaryReadyProvider>
  );
}

type Sheet = 'engine' | 'settings' | 'memory' | 'shortcuts' | 'delete';
function AdvancedChatSheets({
  model: m,
  view,
  sheet,
  onSheetChange,
  onNewConversation,
}: {
  model: ChatPageModel;
  view: AdvancedChatView | undefined;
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
      <AdvancedMemorySheet
        open={sheet === 'memory' && Boolean(view)}
        onClose={close}
        sessionId={e.activeSessionId}
        rounds={view?.history_rounds ?? 0}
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
    </>
  );
}

function ContentArea({
  model: m,
  view,
  start,
  ask,
}: {
  model: ChatPageModel;
  view: AdvancedChatView | undefined;
  start: ReturnType<typeof useConversationStart>;
  ask: AskBeforeSpend;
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
    <div className="bd-content-area relative flex min-h-0 flex-1 flex-col" data-bd-w="sm">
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
    </div>
  );
}

function useRootStyle(viewportHeight: number | null, backgroundUrl: string | null) {
  const hydrate = useAdvancedChatStore((state) => state.hydrate);
  useEffect(() => hydrate(), [hydrate]);
  const look = useAdvancedChatStore((state) => state.prefs.look);
  return useMemo(() => {
    // 底色盖在图上，盖得越实背景越淡
    const veil = `hsl(var(--background) / ${1 - look.background / 100})`;
    const style: CSSProperties & Record<`--${string}`, string | number> = {
      // 跟着可视区域走：iOS 弹键盘时 100dvh 不变，整页会被顶上去
      height: viewportHeight ? `${viewportHeight}px` : '100dvh',
      '--reply-scale': look.font / 100,
      '--advanced-line': look.line,
      '--advanced-bubble': look.bubble / 100,
      '--advanced-background': backgroundUrl
        ? `linear-gradient(${veil}, ${veil}), url(${JSON.stringify(backgroundUrl)})`
        : 'none',
    };
    return style;
  }, [viewportHeight, look, backgroundUrl]);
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
