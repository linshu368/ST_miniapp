'use client';

import dynamic from 'next/dynamic';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { AlertCircle, Trash2, X } from 'lucide-react';
import { CREATOR_TEST_MAX_ROUNDS, type ChatMessage } from '@miniapp/shared';
import {
  GenerationConfigOverrideContext,
  useGenerationConfigQuery,
  type GenerationConfigOverride,
} from '@/lib/api/generation-config';
import { accountScope } from '@/lib/auth/session';
import { usePageReady } from '@/lib/perf/page-ready';
import { choiceButtonsDisabled } from '@/lib/text-postprocess/choice-gate';
import { planMessageReply } from '@/lib/text-postprocess/reply-plan';
import { lobbyImageUrl } from '@/components/characters/character-card';
import { ChatComposer } from '@/components/chat/chat-composer';
import { ChatMessageList } from '@/components/chat/chat-message-list';
import { ChatRoundDeleteContext } from '@/components/chat/chat-message-editing';
import { ChatRegenerateButton } from '@/components/chat/chat-regenerate-button';
import { getChatReplyPresentation } from '@/components/chat/chat-reply-presentation';
import { ChatSurface } from '@/components/chat/chat-surface';
import { ChatSecondaryReadyProvider } from '@/components/chat/chat-entry-readiness';
import {
  applyCreatorTestPreferences,
  useCreatorTestPreferencesStore,
} from '@/stores/creator-test-preferences-store';
import {
  CreatorTestChangedBanner,
  CreatorTestEngineSheet,
  CreatorTestTitleBar,
  CreatorTestTopBar,
} from './creator-test-header';
import {
  CreatorTestPendingBar,
  CreatorTestPreviousReply,
  CreatorTestSettingsSheet,
} from './creator-test-settings';
import { useCreatorTestChat, type CreatorTestChatModel } from './use-creator-test-chat';
import { useSyncTestChatAssistantContext } from '@/components/creator-assistant/use-creator-assistant-page-context';

const ChatStatusPanel = dynamic(
  () => import('@/components/status-bar/chat-status-panel').then((m) => m.ChatStatusPanel),
  { ssr: false }
);
const ChatMessageVoiceFooter = dynamic(
  () => import('@/components/chat/chat-message-voice').then((m) => m.ChatMessageVoiceFooter),
  { ssr: false }
);

type Props = { model: CreatorTestChatModel };

/** 「自定义」在试聊页里读写本机那份（平时的设置叠上试聊改过的项）。 */
function CreatorTestPreferencesProvider({ children }: { children: ReactNode }) {
  const scope = accountScope();
  const base = useGenerationConfigQuery(true).data?.config;
  const prefs = useCreatorTestPreferencesStore((state) => state.prefs);
  const hydrate = useCreatorTestPreferencesStore((state) => state.hydrate);
  useEffect(() => hydrate(scope), [hydrate, scope]);
  const value = useMemo<GenerationConfigOverride>(() => {
    const store = useCreatorTestPreferencesStore.getState();
    return {
      apply: (data) => applyCreatorTestPreferences(data, prefs),
      save: (request) => store.save(request, base),
      setCustomStyleEnabled: (id, enabled) => store.setCustomStyleEnabled(id, enabled, base),
      customized: Object.keys(prefs).length > 0,
      reset: store.reset,
    };
  }, [base, prefs]);
  return (
    <GenerationConfigOverrideContext.Provider value={value}>
      {children}
    </GenerationConfigOverrideContext.Provider>
  );
}

export function CreatorTestChatPage({ characterId }: { characterId: string }) {
  return (
    <CreatorTestPreferencesProvider>
      <CreatorTestChat characterId={characterId} />
    </CreatorTestPreferencesProvider>
  );
}

function CreatorTestChat({ characterId }: { characterId: string }) {
  const m = useCreatorTestChat(characterId);
  const [engineOpen, setEngineOpen] = useState(false);
  usePageReady(
    '/chat/:id/test',
    m.ready || (m.session.missing.length > 0 && !m.session.sessionId),
    false,
    Boolean(m.session.error)
  );
  useSyncTestChatAssistantContext({
    pathname: `/chat/${encodeURIComponent(characterId)}/test`,
    roundsUsed: m.rounds,
    hasUnsavedChanges: m.session.changed.length > 0,
    draft: m.session.draft ?? undefined,
  });
  const cover = m.session.character?.cover_url ?? null;
  return (
    <ChatSecondaryReadyProvider value={m.ready}>
      <ChatSurface
        characterId={characterId}
        coverSource={cover}
        userScope={m.userScope}
        viewportHeight={m.viewportHeight}
      >
        <CreatorTestTopBar model={m} />
        <CreatorTestTitleBar model={m} onOpenEngine={() => setEngineOpen(true)} />
        <CreatorTestChangedBanner model={m} />
        <CreatorTestBody model={m} />
        <CreatorTestEngineSheet model={m} open={engineOpen} onOpenChange={setEngineOpen} />
        <CreatorTestToast model={m} />
        {m.ready ? (
          <ChatStatusPanel
            sessionId={m.session.sessionId}
            characterName={m.session.character?.name ?? ''}
            generating={m.turn.generating}
            returnTo={`/chat/${encodeURIComponent(characterId)}/test`}
            free
          />
        ) : null}
      </ChatSurface>
    </ChatSecondaryReadyProvider>
  );
}

function CreatorTestBody({ model: m }: Props) {
  const { session } = m;
  // 进页时就缺：回编辑页补；已经在聊、在抽屉里删空了，发送时再提示，不把对话换掉
  if (session.missing.length > 0 && !session.sessionId)
    return (
      <CreatorTestState
        text={`先写好${session.missing.join('和')}再试聊`}
        action="回去编辑"
        onAction={m.toEditor}
      />
    );
  if (session.error)
    return <CreatorTestState text={session.error} action="重新试试" onAction={session.retry} />;
  if (!m.ready) return <CreatorTestState text="正在准备试聊…" />;
  return (
    <>
      <ChatRoundDeleteContext.Provider value={m.deleteRound}>
        <CreatorTestMessages model={m} />
      </ChatRoundDeleteContext.Provider>
      <CreatorTestNotice model={m} />
      {m.settingsOpen ? (
        <CreatorTestSettingsSheet model={m} />
      ) : (
        <>
          <CreatorTestPendingBar model={m} />
          {m.full && !m.turn.generating ? (
            <CreatorTestFull model={m} />
          ) : (
            <CreatorTestComposer model={m} />
          )}
        </>
      )}
    </>
  );
}

function CreatorTestState({
  text,
  action,
  onAction,
}: {
  text: string;
  action?: string;
  onAction?: () => void;
}) {
  return (
    <div className="grid flex-1 place-content-center gap-3 px-8 text-center" role="status">
      <p className="text-[13px] text-muted-foreground">{text}</p>
      {action && onAction ? (
        <button
          type="button"
          onClick={onAction}
          className="mx-auto min-h-11 rounded-xl border border-border bg-card px-5 text-[13px]"
        >
          {action}
        </button>
      ) : null}
    </div>
  );
}

function CreatorTestMessages({ model: m }: Props) {
  const t = m.turn;
  const busy = t.generating || t.serverBusy || m.editingMessage || m.undo.clearing;
  return (
    <ChatMessageList
      key={m.session.sessionId ?? 'pending'}
      messages={m.messages}
      characterId={m.characterId}
      onQuickSend={(text) => {
        if (busy || !m.ready || !m.guard.canDispatch()) return;
        void m.guard.runTurn({ mode: 'send', content: text });
      }}
      freeZoneCatalog={m.catalog.data}
      editDisabled={t.generating || t.serverBusy || !m.ready}
      onEditingChange={m.setEditingMessage}
      viewportHeight={m.viewportHeight}
      characterName={m.session.character?.name ?? ''}
      characterAvatarUrl={
        m.session.character?.cover_url ? lobbyImageUrl(m.session.character.cover_url) : null
      }
      userAvatarUrl={null}
      hasMore={m.history.hasMoreEarlier}
      loadingEarlier={m.history.loadingEarlier}
      onLoadEarlier={() => void m.history.handleLoadEarlier()}
      pure={false}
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
        m.full ||
        choiceButtonsDisabled({
          message,
          messages: m.messages,
          gates: m.choices.gates,
          lock: m.choices.lock,
        })
      }
      onChoice={m.choices.handleChoice}
      detailsDefaultOpen={m.preferences.detailsDefaultOpen}
      thinkingByMessage={t.thinkingByMessage}
      renderFooter={(message, _tools, editAction) => (
        <CreatorTestFooter model={m} message={message} editAction={editAction} busy={busy} />
      )}
    />
  );
}

/** 回复底部：字数、改正文、最后一条可重写、删这一轮；不放语音、点赞、分支。 */
function CreatorTestFooter({
  model: m,
  message,
  editAction,
  busy,
}: Props & { message: ChatMessage; editAction: ReactNode; busy: boolean }) {
  const t = m.turn;
  const showRegenerate = t.canRegenerate && message.id === t.lastMessage?.id;
  const deletable = message.turn_index > 0 && message.status !== 'streaming';
  return (
    <>
      {message.id === t.lastMessage?.id && message.status !== 'streaming' ? (
        <CreatorTestPreviousReply model={m} turnIndex={message.turn_index} />
      ) : null}
      <ChatMessageVoiceFooter
        charCount={message.content.length}
        voice={null}
        editAction={editAction}
        regenerate={
          showRegenerate ? (
            <ChatRegenerateButton
              onRegenerate={() => void m.guard.runTurn({ mode: 'regenerate' })}
              pending={false}
              disabled={busy}
              label={getChatReplyPresentation(message) === 'complete' ? '换一个回复' : '重新生成'}
            />
          ) : null
        }
        likeAction={
          deletable ? (
            <button
              type="button"
              aria-label={`删除第${message.turn_index}轮`}
              title="删除这一轮"
              disabled={busy}
              onClick={() => m.deleteRound(message)}
              className="inline-flex size-11 items-center justify-center text-muted-foreground/70 disabled:opacity-30"
            >
              <Trash2 className="size-4" aria-hidden />
            </button>
          ) : null
        }
      />
    </>
  );
}

function CreatorTestNotice({ model: m }: Props) {
  const error = m.turn.streamError;
  if (!error) return null;
  return (
    <div
      role="status"
      aria-live="polite"
      className="mx-4 mb-2 flex items-center gap-2 rounded-xl border border-destructive/30 bg-destructive/10 px-3 py-2 text-destructive"
    >
      <AlertCircle className="h-4 w-4 shrink-0" aria-hidden />
      <span className="min-w-0 flex-1 text-[12px]">{error}</span>
      <button
        type="button"
        onClick={() => m.turn.setStreamError(null)}
        aria-label="关闭提示"
        className="shrink-0 opacity-60 hover:opacity-100"
      >
        <X className="h-3.5 w-3.5" aria-hidden />
      </button>
    </div>
  );
}

function CreatorTestComposer({ model: m }: Props) {
  const t = m.turn;
  if (m.editingMessage) return null;
  return (
    <ChatComposer
      viewportHeight={m.viewportHeight}
      value={m.draft}
      onChange={m.setDraft}
      onSend={() => void m.handleSend()}
      onStop={() => void t.abort()}
      cancelling={t.cancelling}
      generating={t.generating}
      disabled={!m.ready || t.serverBusy || m.session.restarting}
      detailsDefaultOpen={m.preferences.detailsDefaultOpen}
      onDetailsDefaultOpenChange={m.preferences.handleDetailsDefaultOpenChange}
      thinkingEnabled={m.preferences.thinkingEnabled}
      onThinkingEnabledChange={(enabled) => {
        m.preferences.changeThinkingEnabled(enabled);
        m.thinkingNotice.onThinkingToggled(enabled);
      }}
      notice={m.thinkingNotice.notice}
    />
  );
}

function CreatorTestFull({ model: m }: Props) {
  return (
    <div className="mx-3 mb-[max(12px,env(safe-area-inset-bottom))] flex items-center gap-3 rounded-2xl border border-border bg-card px-3.5 py-3">
      <span className="min-w-0 flex-1 text-[13px] leading-[1.55]">
        这段试聊满 {CREATOR_TEST_MAX_ROUNDS} 轮了
        <small className="block text-[11.5px] text-muted-foreground">请清空重来</small>
      </span>
      <button
        type="button"
        onClick={m.clear}
        className="h-[34px] shrink-0 rounded-[10px] bg-primary px-3 text-[12.5px] font-semibold text-primary-foreground"
      >
        清空重来
      </button>
    </div>
  );
}

function CreatorTestToast({ model: m }: Props) {
  const toast = m.undo.toast;
  if (!toast) return null;
  return (
    <div
      role="status"
      className="pointer-events-auto fixed inset-x-0 bottom-[calc(env(safe-area-inset-bottom)+96px)] z-40 mx-auto flex w-fit max-w-[90%] items-center gap-3 rounded-full bg-foreground/90 py-2 pl-4 pr-2 text-[12.5px] text-background shadow-lg"
    >
      <span>{toast.text}</span>
      {toast.undo ? (
        <button
          type="button"
          onClick={m.undo.undo}
          className="min-h-8 rounded-full px-2.5 font-semibold text-primary-foreground/95 underline-offset-4"
        >
          撤销
        </button>
      ) : null}
    </div>
  );
}
