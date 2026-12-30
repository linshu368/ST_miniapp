'use client';

import dynamic from 'next/dynamic';
import { useCallback, useRef } from 'react';
import { AlertCircle, X } from 'lucide-react';
import { FIRST_TOKEN_RETRY_MESSAGE, type ChatMessage } from '@miniapp/shared';
import type { ChatPageModel } from '@/hooks/use-chat-page';
import { useExitCardRelay } from '@/hooks/use-exit-card-relay';
import { useTrackImageIntro } from '@/hooks/use-chat-image-intro';
import { useMemoryDraft } from '@/hooks/use-memory-draft';
import {
  CONVERSATION_RECOVERING_MESSAGE,
  CONVERSATION_SLOW_NETWORK_MESSAGE,
} from '@/lib/api/conversation-stream';
import { choiceButtonsDisabled } from '@/lib/text-postprocess/choice-gate';
import { planMessageReply } from '@/lib/text-postprocess/reply-plan';
import { ChatComposer } from './chat-composer';
import { ChatMessageList } from './chat-message-list';
import { useChatMessageRenderFooter } from './chat-page-footer';
import { canBranchFromMessage } from './chat-reply-presentation';
import { ChatSurface } from './chat-surface';
import { ChatToolsSheet } from './chat-tools-sheet';
import { ChatTopBar } from './chat-top-bar';
import { ContinuationShareEntry } from '@/components/continuations/continuation-share-entry';
import {
  ContinuationOrigin,
  ContinuationPlayCard,
} from '@/components/continuations/continuation-play-card';
import { ChatSplash } from './chat-splash';
import { ChatSecondaryReadyProvider } from './chat-entry-readiness';
import { ChatPureModeHint, useChatPureMode } from './chat-pure-mode';
import { InChatCheckoutHost } from '@/components/payment/in-chat-checkout-host';
import { useSyncChatPlayerAssistantContext } from '@/components/player-assistant/use-player-assistant-chat-context';

const CharacterDetailSheet = dynamic(
  () =>
    import('@/components/characters/character-detail-sheet').then((m) => m.CharacterDetailSheet),
  { ssr: false }
);
const ChatStatusPanel = dynamic(
  () => import('@/components/status-bar/chat-status-panel').then((m) => m.ChatStatusPanel),
  { ssr: false }
);
const ChatImageViewer = dynamic(
  () => import('./chat-image-viewer').then((m) => m.ChatImageViewer),
  { ssr: false }
);
const ChatSessionDrawer = dynamic(
  () => import('./chat-session-drawer').then((m) => m.ChatSessionDrawer),
  { ssr: false }
);
const ExitCardRelaySheet = dynamic(
  () => import('@/components/growth/exit-card-relay-sheet').then((m) => m.ExitCardRelaySheet),
  { ssr: false }
);
type Props = { model: ChatPageModel };
type PureProps = Props & { pure: boolean };

export function ChatPageContent({ model }: Props) {
  const { entry, character, viewportHeight } = model;
  const pure = useChatPureMode();
  useSyncChatPlayerAssistantContext({
    characterId: entry.characterId,
    guestChat: model.guestChat,
    catalogData: model.catalog.data,
    thinkingEnabled: model.thinking.enabled,
  });
  return (
    <ChatSecondaryReadyProvider value={entry.enrichReady}>
      <ChatSurface
        characterId={entry.characterId}
        coverSource={character?.avatar_url ?? null}
        userScope={entry.userScope}
        viewportHeight={viewportHeight}
      >
        <ChatPageHeader model={model} />
        <ChatPageMessages model={model} pure={pure} />
        <ChatPageNotice model={model} />
        <ChatPageComposer model={model} />
        <ChatPagePanels model={model} />
        <ChatPureModeHint />
        <ChatSplash
          backHref={entry.session.backHref}
          characterId={entry.characterId}
          character={character}
          ready={entry.session.ready}
          error={entry.session.entryError}
          onRetry={entry.session.retryEntry}
        />
      </ChatSurface>
    </ChatSecondaryReadyProvider>
  );
}

export function backLabel(href: string) {
  if (href === '/chats') return '返回对话';
  if (href === '/creation?tab=created') return '返回我的创作';
  if (href === '/creation?tab=favorites') return '返回收藏';
  if (href.startsWith('/creation/advanced/')) return '返回编辑';
  return href.startsWith('/creators/') ? '返回作者空间' : '返回发现';
}

function ChatPageHeader({ model: m }: Props) {
  const e = m.entry;
  return (
    <ChatTopBar
      backLabel={backLabel(e.session.backHref)}
      onBack={m.goBack}
      characterId={e.characterId}
      title={m.title}
      characterName={m.character?.name}
      onOpenCharacter={() => {
        e.setCharacterPanelLoaded(true);
        e.setCharacterPanel('intro');
      }}
      onOpenSessions={() => {
        e.setSessionsLoaded(true);
        e.setSessionsOpen(true);
      }}
      returnTo={e.session.returnTo}
      generating={m.turn.generating}
      shareSlot={
        m.guestChat ? null : (
          <ContinuationShareEntry
            characterId={e.characterId}
            sessionId={e.activeSessionId}
            characterName={m.character?.name ?? ''}
            share={e.session.conversationQuery.data?.continuation_share}
            messages={m.turn.messages}
            catalog={m.catalog.data}
          />
        )
      }
    />
  );
}

function ChatPageMessages({ model: m, pure }: PureProps) {
  const { entry: e, turn: t, history: h, branch, guard } = m;
  const quickSendRef = useRef({
    blocked:
      t.generating || t.serverBusy || branch.creating || e.editingMessage || !e.session.ready,
    runTurn: guard.runTurn,
  });
  quickSendRef.current = {
    blocked:
      t.generating || t.serverBusy || branch.creating || e.editingMessage || !e.session.ready,
    runTurn: guard.runTurn,
  };
  const handleQuickSend = useCallback((text: string) => {
    if (quickSendRef.current.blocked) return;
    void quickSendRef.current.runTurn({ mode: 'send', content: text });
  }, []);
  const handleLoadEarlier = useCallback(() => void h.handleLoadEarlier(), [h]);
  const branchRef = useRef({
    blocked: t.generating || t.serverBusy || e.editingMessage,
    fork: branch.fork,
  });
  branchRef.current = {
    blocked: t.generating || t.serverBusy || e.editingMessage,
    fork: branch.fork,
  };
  const handleBranchMessage = useCallback((message: ChatMessage) => {
    if (!branchRef.current.blocked) void branchRef.current.fork(message);
  }, []);
  const handleRegenerate = useCallback(() => {
    void quickSendRef.current.runTurn({ mode: 'regenerate' });
  }, []);
  const renderFooter = useChatMessageRenderFooter(m, pure, handleRegenerate);
  useTrackImageIntro({
    canDraw: m.image.canDraw,
    sessionId: e.activeSessionId,
    generating: t.generating,
    lastMessage: t.lastMessage,
    pure,
  });

  return (
    <ChatMessageList
      key={e.activeSessionId ?? 'pending'}
      messages={t.messages}
      characterId={e.characterId}
      onQuickSend={handleQuickSend}
      freeZoneCatalog={m.catalog.data}
      editDisabled={t.generating || t.serverBusy || branch.creating || !e.session.ready}
      onEditingChange={e.setEditingMessage}
      viewportHeight={m.viewportHeight}
      characterName={m.character?.name ?? ''}
      characterAvatarUrl={m.characterAvatarUrl}
      userAvatarUrl={m.userAvatarUrl}
      hasMore={h.hasMoreEarlier}
      loadingEarlier={h.loadingEarlier}
      onLoadEarlier={handleLoadEarlier}
      onTrimHistory={h.trimToRecent}
      pure={pure}
      awaitingFirstToken={
        t.generating &&
        t.streaming?.assistantMessageId === null &&
        !(
          t.lastMessage?.role === 'assistant' &&
          t.lastMessage.turn_index === t.streaming.turnIndex &&
          t.lastMessage.revision === t.streaming.revision &&
          t.lastMessage.request_id === t.streaming.requestId
        )
      }
      replyStalled={t.replyStalled}
      streamingMessageId={t.streaming?.assistantMessageId ?? null}
      freeZoneSwitchNotice={t.freeZoneSwitchNotice}
      displayName={m.displayName}
      replyPlanFor={(message) => planMessageReply(message, m.versionStates)}
      choiceDisabledFor={(message) =>
        choiceButtonsDisabled({
          message,
          messages: t.messages,
          gates: m.choices.gates,
          lock: m.choices.lock,
        })
      }
      onChoice={m.choices.handleChoice}
      detailsDefaultOpen={e.preferences.detailsDefaultOpen}
      thinkingByMessage={t.thinkingByMessage}
      canBranchMessage={canBranchFromMessage}
      branchingMessageId={branch.pendingMessageId}
      onBranchMessage={handleBranchMessage}
      canRegenerate={t.canRegenerate}
      regenerateDisabled={t.generating || branch.creating || e.editingMessage}
      renderFooter={renderFooter}
      topSlot={<ContinuationOrigin character={m.character} />}
      bottomSlot={
        pure ? null : <ContinuationPlayCard character={m.character} messages={t.messages} />
      }
    />
  );
}

function softNotice(message: string): boolean {
  return [
    FIRST_TOKEN_RETRY_MESSAGE,
    CONVERSATION_RECOVERING_MESSAGE,
    CONVERSATION_SLOW_NETWORK_MESSAGE,
  ].includes(message);
}

export function ChatPageNotice({ model: m }: Props) {
  const { turn: t } = m;
  if (!t.streamError) return null;
  return (
    <div
      role="status"
      aria-live="polite"
      className={
        softNotice(t.streamError)
          ? 'mx-4 mb-2 flex items-center gap-2 px-3 py-2 text-muted-foreground'
          : 'mx-4 mb-2 flex items-center gap-2 rounded-xl border border-destructive/30 bg-destructive/10 px-3 py-2 text-destructive'
      }
    >
      {!softNotice(t.streamError) ? <AlertCircle className="h-4 w-4 shrink-0" aria-hidden /> : null}
      <span className="min-w-0 flex-1 text-[12px]">{t.streamError}</span>
      {t.streamError === FIRST_TOKEN_RETRY_MESSAGE && t.canRegenerate ? (
        <button
          type="button"
          onClick={() => void m.guard.retry()}
          disabled={t.generating || t.serverBusy || m.branch.creating}
          className="shrink-0 text-[12px] underline decoration-current/30 underline-offset-4 hover:text-foreground disabled:opacity-50"
        >
          再试一次
        </button>
      ) : null}
      <button
        type="button"
        onClick={() => t.setStreamError(null)}
        aria-label="关闭提示"
        className="shrink-0 opacity-60 hover:opacity-100"
      >
        <X className="h-3.5 w-3.5" aria-hidden />
      </button>
    </div>
  );
}

function ChatPageComposer({ model: m }: Props) {
  const { entry: e, turn: t } = m;
  const { value: draft, setValue: setDraft } = useMemoryDraft(e.draftKey);
  if (e.editingMessage) return null;
  return (
    <ChatComposer
      viewportHeight={m.viewportHeight}
      value={draft}
      onChange={setDraft}
      onSend={m.handleSend}
      onStop={() => void t.abort()}
      cancelling={t.cancelling}
      generating={t.generating}
      disabled={!e.session.ready || t.serverBusy || m.branch.creating || e.editingMessage}
      detailsDefaultOpen={e.preferences.detailsDefaultOpen}
      onDetailsDefaultOpenChange={e.preferences.handleDetailsDefaultOpenChange}
      thinkingEnabled={m.thinking.enabled}
      thinkingHidden={m.guestChat}
      onThinkingEnabledChange={(enabled) => {
        m.thinking.changeEnabled(enabled);
        m.thinkingNotice.onThinkingToggled(enabled);
      }}
      notice={m.thinkingNotice.notice}
      leftSlot={
        <ChatToolsSheet characterId={e.characterId} coverSource={m.character?.avatar_url ?? null} />
      }
    />
  );
}

// [EXP: stage3-2026-12-29-exit-card-relay]
function ExitCardRelayHost({ model: m }: Props) {
  const relay = useExitCardRelay({
    characterId: m.entry.characterId,
    messages: m.turn.messages,
    guestChat: m.guestChat,
  });
  if (!relay.open) return null;
  return (
    <ExitCardRelaySheet
      open={relay.open}
      cards={relay.cards}
      onOpenChange={relay.onOpenChange}
      onSelectCard={relay.onSelectCard}
      onLeaveToLobby={relay.onLeaveToLobby}
    />
  );
}

function ChatPagePanels({ model: m }: Props) {
  const e = m.entry;
  return (
    <>
      <ChatPageDrawers model={m} />
      {m.image.viewing ? <ChatImageViewer image={m.image} messageId={m.image.viewing} /> : null}
      {e.enrichReady ? (
        <ChatStatusPanel
          sessionId={e.activeSessionId}
          characterName={m.character?.name ?? ''}
          generating={m.turn.generating}
          returnTo={e.session.returnTo}
        />
      ) : null}
      <ExitCardRelayHost model={m} />
      {!m.guestChat ? (
        <InChatCheckoutHost
          characterName={m.character?.name}
          characterAvatarUrl={m.character?.avatar_url ?? null}
        />
      ) : null}
    </>
  );
}

/** 角色资料和对话记录，高级卡的对话页也用这两个。 */
export function ChatPageDrawers({ model: m }: Props) {
  const e = m.entry;
  const session = e.session;
  return (
    <>
      {e.characterPanelLoaded ? (
        <CharacterDetailSheet
          characterId={e.characterPanel ? e.characterId : null}
          summary={m.character}
          initialTab={e.characterPanel ?? 'intro'}
          inConversation
          onClose={() => e.setCharacterPanel(null)}
          onEnter={() => e.setCharacterPanel(null)}
        />
      ) : null}
      {e.sessionsLoaded ? (
        <ChatSessionDrawer
          open={e.sessionsOpen}
          onOpenChange={e.setSessionsOpen}
          characterId={e.characterId}
          characterName={m.character?.name}
          activeSessionId={e.activeSessionId}
          onSelect={(id) => {
            m.branch.leaveView();
            m.handoff.clear();
            session.selectSession(id);
          }}
          onCreateConversation={() => {
            m.branch.leaveView();
            m.handoff.clear();
            session.openNewConversation();
          }}
          creating={session.createConversation.isPending}
        />
      ) : null}
    </>
  );
}
