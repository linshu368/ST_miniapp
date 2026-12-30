'use client';

import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
  type RefObject,
} from 'react';
import { CHAT_MESSAGE_EDIT_ROUNDS, type AdvancedChatView, type ChatMessage } from '@miniapp/shared';
import {
  ChatMessageActionDialog,
  useChatMessageActions,
  useMessageListMenuTarget,
} from '@/components/chat/chat-message-action-dialog';
import { ChatMessageInlineEditor } from '@/components/chat/chat-message-editing';
import {
  EarlierMessagesButton,
  LatestJumpButton,
} from '@/components/chat/chat-message-list-overlays';
import { canBranchFromMessage } from '@/components/chat/chat-reply-presentation';
import type { ChatPageModel } from '@/hooks/use-chat-page';
import { displayRuleSteps, DisplayRuleRunner } from '@/lib/advanced-chat/display-rules';
import { openExternalUrl } from '@/lib/telegram/hooks';
import { cn } from '@/lib/utils';
import { useAdvancedChatStore } from '@/stores/advanced-chat-store';
import {
  AdvancedMessage,
  type AdvancedDisplayContext,
  type AdvancedMessageActions,
} from './advanced-message';
import { AdvancedMessageRow, MESSAGE_LIST_CLASS } from './advanced-message-row';
import { fillAdvancedDraft, type ReadingJump } from './advanced-composer';
import { OutsideContent } from './advanced-stage';
import { ConversationSearch } from './conversation-search';
import { AdvancedWaiting } from './advanced-waiting';
import { aiBubbleClass, replyLook, type ReplyLook } from './bubble-style';
import type { AskBeforeSpend } from './spend-confirm';
import { useFollowingScroll } from './use-following-scroll';

/** 最后几条不卸载，出字和重新生成时不会闪 */
const PINNED_MESSAGES = 2;

export interface JumpHandle {
  jump: (to: ReadingJump) => void;
  search: () => void;
}

/**
 * 大世界卡的消息列表。不用简洁模式的虚拟列表：那边靠 transform 定位，会困住作者贴屏幕的面板。
 */
export function AdvancedMessageList({
  model: m,
  view,
  ask,
  onCopy,
  jumpRef,
}: {
  model: ChatPageModel;
  view: AdvancedChatView;
  ask: AskBeforeSpend;
  onCopy: (text: string) => void;
  /** 输入栏上的搜索和上下箭头用 */
  jumpRef: RefObject<JumpHandle>;
}) {
  const { entry: e, turn: t, history: h, branch, guard } = m;
  const messages = useMemo(() => t.messages.filter(isShown), [t.messages]);
  const latestTurn = messages.at(-1)?.turn_index ?? 0;
  const { blocked, waiting } = turnState(m);
  const actions = useChatMessageActions({
    messages: t.messages,
    editDisabled: blocked,
    onEditingChange: e.setEditingMessage,
    onBranch: (message) => {
      if (!blocked) void branch.fork(message);
    },
  });
  const scroll = useFollowingScroll(t.streaming, {
    messages,
    hasMore: h.hasMoreEarlier,
    loadingEarlier: h.loadingEarlier,
    onLoadEarlier: () => void h.handleLoadEarlier(),
    awaitingFirstToken: waiting,
  });
  const { searching, closeSearch } = useComposerButtons(jumpRef, scroll);
  const menuTarget = useMessageListMenuTarget({
    menuMessageId: actions.menuState?.messageId ?? null,
    visibleMessages: messages,
    latestTurn,
    canBranchMessage: canBranchFromMessage,
    branchingMessageId: branch.pendingMessageId,
  });

  const context = useDisplayContext(view, onCopy);
  const messageActions = useMessageActions(actions, guard, ask, scroll.showMessage);
  const editAndRegenerate = regenerateEdited(actions, guard, ask);
  const turnKey = t.streaming?.requestId ?? 'server';

  return (
    <>
      <div
        ref={scroll.scrollRef}
        onScroll={scroll.handleScroll}
        onWheel={scroll.handleWheel}
        onTouchStart={scroll.handleTouchStart}
        onTouchMove={scroll.handleTouchMove}
        onClick={(event) => pickOption(event, e.draftKey) || openMessageLink(event)}
        className={MESSAGE_LIST_CLASS}
      >
        <div ref={scroll.contentRef}>
          {h.hasMoreEarlier ? (
            <EarlierMessagesButton loading={h.loadingEarlier} onLoadEarlier={scroll.loadEarlier} />
          ) : null}
          {messages.map((message, index) => (
            <AdvancedMessageRow
              key={message.id}
              id={message.id}
              pinned={
                index >= messages.length - PINNED_MESSAGES ||
                actions.editingMessageId === message.id
              }
              estimatedHeight={message.role === 'user' ? 110 : 360}
              scrollRef={scroll.scrollRef}
            >
              {actions.editingMessageId === message.id ? (
                <WholeReplyEditor
                  message={message}
                  disabled={blocked}
                  viewportHeight={m.viewportHeight}
                  actions={actions}
                  onRegenerate={
                    message.role === 'user' && message.turn_index === latestTurn
                      ? editAndRegenerate
                      : undefined
                  }
                />
              ) : (
                <AdvancedMessage
                  message={message}
                  turn={index === messages.length - 1 ? turnKey : undefined}
                  editable={isEditable(message, latestTurn)}
                  canBranch={canBranchFromMessage(message)}
                  canRegenerate={
                    index === messages.length - 1 && message.role === 'assistant'
                      ? t.canRegenerate && !blocked && !e.editingMessage
                      : null
                  }
                  context={context}
                  actions={messageActions}
                />
              )}
            </AdvancedMessageRow>
          ))}
          {waiting ? <WaitingBubble turn={turnKey} look={context.look} /> : null}
          <RefusalTip last={messages.at(-1)} />
        </div>
      </div>
      <FloatingBars
        model={m}
        messages={messages}
        scroll={scroll}
        editing={actions.editing}
        searching={searching}
        onCloseSearch={closeSearch}
      />
      <MessageMenu actions={actions} target={menuTarget} disabled={blocked} />
    </>
  );
}

/** 浮在消息上面、不归作者的样式管的两样：搜索条、有新回复时的提醒 */
function FloatingBars({
  model: { history, turn, characterAvatarUrl },
  messages,
  scroll,
  editing,
  searching,
  onCloseSearch,
}: {
  model: ChatPageModel;
  messages: ChatMessage[];
  scroll: ReturnType<typeof useFollowingScroll>;
  editing: boolean;
  searching: boolean;
  onCloseSearch: () => void;
}) {
  // 平时用输入栏上的箭头，不挡正文；有新回复时才浮出来提醒
  const remind = scroll.showLatestJump && (scroll.hasUnseenReply || turn.generating) && !editing;
  return (
    <OutsideContent place="overlay">
      {remind ? (
        <LatestJumpButton
          unseen={scroll.hasUnseenReply}
          avatarUrl={characterAvatarUrl}
          onClick={scroll.jumpToLatest}
        />
      ) : null}
      {searching ? (
        <ConversationSearch
          messages={messages}
          hasMore={history.hasMoreEarlier}
          loading={history.loadingEarlier}
          onLoadEarlier={scroll.loadEarlier}
          onShow={scroll.showMessage}
          onClose={onCloseSearch}
        />
      ) : null}
    </OutsideContent>
  );
}

const WaitingBubble = ({ turn, look }: { turn: string; look: ReplyLook }) => (
  <div className={cn('bd-ai-msg', aiBubbleClass(look))}>
    <AdvancedWaiting turn={turn} />
  </div>
);

/** blocked：正在出字或切分支，消息不能改；waiting：已经发出去，新内容还没来（续写时原回复还在上面） */
function turnState({ entry, turn, branch }: ChatPageModel) {
  const { streaming } = turn;
  return {
    blocked: turn.generating || turn.serverBusy || branch.creating || !entry.session.ready,
    waiting:
      streaming !== null &&
      (streaming.assistantMessageId === null ||
        (streaming.prefix !== undefined && streaming.text === streaming.prefix)),
  };
}

const REFUSED = new Set(['content_filter', 'refusal']);
function RefusalTip({ last }: { last: ChatMessage | undefined }) {
  const enabled = useAdvancedChatStore((state) => state.prefs.refusalTip);
  // 改过或切回了别的版本，显示的已经不是拒答那一版
  if (!enabled || last?.edit_version || !REFUSED.has(last?.finish_reason ?? '')) return null;
  return (
    <p role="status" className="py-2 text-[12.5px] text-muted-foreground">
      模型拒答了这一轮，可以重新生成或换个引擎
    </p>
  );
}

/** 「继续剧情」那一轮玩家没说话，不显示空气泡 */
const isShown = ({ deleted, role, content }: ChatMessage) =>
  !deleted && (role === 'assistant' || Boolean(content.trim()));

type ListActions = ReturnType<typeof useChatMessageActions>;
type RegenerateEdited = (message: ChatMessage, content: string, version: number) => void;

function MessageMenu({
  actions,
  target,
  disabled,
}: {
  actions: ListActions;
  target: ReturnType<typeof useMessageListMenuTarget>;
  disabled: boolean;
}) {
  return (
    <ChatMessageActionDialog
      target={target}
      mode={actions.menuState?.mode ?? null}
      disabled={disabled}
      pending={actions.pending}
      error={actions.error}
      editing={actions.editing}
      onClose={actions.closeMenu}
      onModeChange={actions.setMenuMode}
      onStartEdit={actions.startInlineEdit}
      onBranch={actions.triggerBranch}
      onConfirmDelete={(message) => void actions.confirmDelete(message)}
    />
  );
}

/** 引用保持不变，历史消息不会跟着每次出字重画 */
function useMessageActions(
  { openMenu, setMenuMode, startInlineEdit, submitEdit }: ListActions,
  { runTurn }: ChatPageModel['guard'],
  ask: AskBeforeSpend,
  showMessage: (id: string) => void
): AdvancedMessageActions {
  const latest = useRef({ submitEdit, showMessage });
  latest.current = { submitEdit, showMessage };
  return useMemo(
    () => ({
      onEdit: startInlineEdit,
      onMore: openMenu,
      onDelete: (message) => {
        openMenu(message);
        setMenuMode('delete');
      },
      onRegenerate: () => ask('regenerate', () => void runTurn({ mode: 'regenerate' })),
      onContinue: () =>
        ask('continue_reply', () => void runTurn({ mode: 'regenerate', continueReply: true })),
      onPickVersion: async (message, content) => {
        const done = await latest.current.submitEdit(message, content, message.edit_version ?? 0);
        // 各版长短不一，从头看起
        if (done) window.requestAnimationFrame(() => latest.current.showMessage(message.id));
        return done;
      },
    }),
    [openMenu, setMenuMode, startInlineEdit, runTurn, ask]
  );
}

/** 输入栏上的「搜索」和上下箭头，动的是这里的列表 */
function useComposerButtons(
  ref: RefObject<JumpHandle>,
  { jumpToStart, jumpToLatest }: ReturnType<typeof useFollowingScroll>
) {
  const [searching, setSearching] = useState(false);
  useImperativeHandle(ref, () => ({
    jump: (to) => (to === 'start' ? jumpToStart() : jumpToLatest()),
    search: () => setSearching(true),
  }));
  return { searching, closeSearch: () => setSearching(false) };
}

const regenerateEdited =
  (actions: ListActions, guard: ChatPageModel['guard'], ask: AskBeforeSpend): RegenerateEdited =>
  (...edited) =>
    ask('edit', () => {
      void saveEdit(actions, ...edited).then((saved) => {
        if (saved) void guard.runTurn({ mode: 'regenerate' });
      });
    });

/** 内容没变就不存，直接当作存好了 */
async function saveEdit(
  actions: ListActions,
  message: ChatMessage,
  content: string,
  version: number
): Promise<boolean> {
  if (content !== message.content) return actions.submitEdit(message, content, version);
  actions.cancelInlineEdit();
  return true;
}

function WholeReplyEditor({
  message,
  disabled,
  viewportHeight,
  actions,
  onRegenerate,
}: {
  message: ChatMessage;
  disabled: boolean;
  viewportHeight: number | null;
  actions: ListActions;
  onRegenerate?: RegenerateEdited;
}) {
  return (
    // 编辑框本身半透明，垫一层底色，不然字压在作者的背景图上看不清
    <div className="rounded-2xl bg-background text-foreground">
      <ChatMessageInlineEditor
        message={message}
        wholeReply
        enabled
        disabled={disabled}
        viewportHeight={viewportHeight}
        pending={actions.pending}
        error={actions.error}
        onValidationError={actions.setError}
        onSave={(content, version) => void actions.submitEdit(message, content, version)}
        onRegenerate={
          onRegenerate && ((content, version) => onRegenerate(message, content, version))
        }
        onCancel={actions.cancelInlineEdit}
      />
    </div>
  );
}

function isEditable(message: ChatMessage, latestTurn: number): boolean {
  return (
    message.turn_index > 0 &&
    message.turn_index > latestTurn - CHAT_MESSAGE_EDIT_ROUNDS &&
    message.status !== 'streaming' &&
    !message.id.startsWith('local:')
  );
}

function useDisplayContext(
  view: AdvancedChatView,
  onCopy: (text: string) => void
): AdvancedDisplayContext {
  const [runner] = useState(() => new DisplayRuleRunner());
  useEffect(() => () => runner.close(), [runner]);
  const copyRef = useRef(onCopy);
  copyRef.current = onCopy;
  const stableCopy = useCallback((text: string) => copyRef.current(text), []);
  const { display_rules: rules, title, origin, custom_css: css } = view;
  return useMemo(
    () => ({
      title,
      look: replyLook(origin, css),
      userSteps: displayRuleSteps(rules, 'user'),
      aiSteps: displayRuleSteps(rules, 'ai'),
      runner,
      onCopy: stableCopy,
    }),
    [rules, title, origin, css, runner, stableCopy]
  );
}

/**
 * 日历的卡让模型写出可点的选项：`<div data-action="append-textinput" data-value="…">`，点了把文字填进输入框，由玩家自己发。
 */
function pickOption(event: MouseEvent<HTMLElement>, draftKey: string | null): boolean {
  if (!(event.target instanceof Element)) return false;
  const option = event.target.closest<HTMLElement>(
    '[data-msg-scope][data-role="assistant"] [data-action="append-textinput"]'
  );
  const text = (option?.dataset.value || option?.textContent || '').trim();
  if (!text) return false;
  event.preventDefault();
  fillAdvancedDraft(draftKey, text);
  return true;
}

/** 作者内容里的链接：外链交给系统浏览器，站内 # 锚点只滚动，不改地址（否则要多按一次返回）。 */
function openMessageLink(event: MouseEvent<HTMLElement>): void {
  if (!(event.target instanceof Element)) return;
  const link = event.target.closest<HTMLAnchorElement>('[data-msg-scope] a[href]');
  if (!link) return;
  event.preventDefault();
  const href = link.getAttribute('href')!;
  if (href.startsWith('#')) document.getElementById(href.slice(1))?.scrollIntoView();
  else if (/^https?:/i.test(link.href)) openExternalUrl(link.href);
}
