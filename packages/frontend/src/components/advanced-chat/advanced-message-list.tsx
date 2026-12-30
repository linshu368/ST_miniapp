'use client';

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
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
import { useChatMessageScroll } from '@/components/chat/use-chat-message-scroll';
import type { ChatPageModel } from '@/hooks/use-chat-page';
import { displayRuleSteps, DisplayRuleRunner } from '@/lib/advanced-chat/display-rules';
import { messageThinkingKey } from '@/lib/chat-thinking';
import { openExternalUrl } from '@/lib/telegram/hooks';
import { cn } from '@/lib/utils';
import { useAdvancedChatStore } from '@/stores/advanced-chat-store';
import {
  AdvancedMessage,
  type AdvancedDisplayContext,
  type AdvancedMessageActions,
} from './advanced-message';
import { AdvancedMessageRow, MESSAGE_LIST_CLASS } from './advanced-message-row';
import { fillAdvancedDraft } from './advanced-composer';
import { AI_BUBBLE_CLASS } from './bubble-style';
import type { AskBeforeSpend } from './spend-confirm';

/** 最后几条不卸载，出字和重新生成时不会闪 */
const PINNED_MESSAGES = 2;

/**
 * 高级卡的消息列表。不用简洁模式的虚拟列表：那边靠 transform 定位，会困住作者贴屏幕的面板。
 */
export function AdvancedMessageList({
  model: m,
  view,
  ask,
  onCopy,
}: {
  model: ChatPageModel;
  view: AdvancedChatView;
  ask: AskBeforeSpend;
  onCopy: (text: string) => void;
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
  const scroll = useFollowingScroll(t.streaming?.requestId, {
    messages,
    hasMore: h.hasMoreEarlier,
    loadingEarlier: h.loadingEarlier,
    onLoadEarlier: () => void h.handleLoadEarlier(),
    awaitingFirstToken: waiting,
    thinkingByMessage: t.thinkingByMessage,
  });
  const menuTarget = useMessageListMenuTarget({
    menuMessageId: actions.menuState?.messageId ?? null,
    visibleMessages: messages,
    latestTurn,
    canBranchMessage: canBranchFromMessage,
    branchingMessageId: branch.pendingMessageId,
  });

  const context = useDisplayContext(view, onCopy);
  const messageActions = useMessageActions(actions, guard, ask);
  const editAndRegenerate: RegenerateEdited = (...edited) =>
    ask('edit', () => {
      void saveEdit(actions, ...edited).then((saved) => {
        if (saved) void guard.runTurn({ mode: 'regenerate' });
      });
    });
  const timer = <ReplyTimer turn={t.streaming?.requestId ?? 'server'} />;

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
                  thinking={t.thinkingByMessage[messageThinkingKey(message)]}
                  waiting={index === messages.length - 1 ? timer : undefined}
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
          {waiting ? <div className={cn('bd-ai-msg', AI_BUBBLE_CLASS)}>{timer}</div> : null}
          <RefusalTip last={messages.at(-1)} />
        </div>
      </div>
      {scroll.showLatestJump && !actions.editing ? (
        <LatestJumpButton
          unseen={scroll.hasUnseenReply}
          avatarUrl={m.characterAvatarUrl}
          onClick={scroll.returnToLatest}
        />
      ) : null}
      <MessageMenu actions={actions} target={menuTarget} disabled={blocked} />
    </>
  );
}

/** 玩家自己发起的每一轮（发送、继续剧情、续写、重新生成）都回到最新，之后没往上翻就一直跟着 */
function useFollowingScroll(
  requestId: string | undefined,
  options: Parameters<typeof useChatMessageScroll>[0]
) {
  const scroll = useChatMessageScroll(options);
  useLayoutEffect(() => scroll.absorbShrink());
  const toLatest = useRef(scroll.returnToLatest);
  toLatest.current = scroll.returnToLatest;
  useEffect(() => {
    if (requestId) toLatest.current();
  }, [requestId]);
  return scroll;
}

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
  if (!enabled || !REFUSED.has(last?.finish_reason ?? '')) return null;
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
  { openMenu, setMenuMode, startInlineEdit }: ListActions,
  { runTurn }: ChatPageModel['guard'],
  ask: AskBeforeSpend
): AdvancedMessageActions {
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
    }),
    [openMenu, setMenuMode, startInlineEdit, runTurn, ask]
  );
}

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
      onRegenerate={onRegenerate && ((content, version) => onRegenerate(message, content, version))}
      onCancel={actions.cancelInlineEdit}
    />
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
  const { display_rules: rules, title } = view;
  return useMemo(
    () => ({
      title,
      userSteps: displayRuleSteps(rules, 'user'),
      aiSteps: displayRuleSteps(rules, 'ai'),
      runner,
      onCopy: stableCopy,
    }),
    [rules, title, runner, stableCopy]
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

/** 回复开始前的计时，和春水一样从 0s 往上数；同一轮里换位置不重新计。 */
const startedTurns = { turn: '', at: 0 };
function ReplyTimer({ turn }: { turn: string }) {
  if (startedTurns.turn !== turn) Object.assign(startedTurns, { turn, at: Date.now() });
  const elapsed = () => Math.max(0, Math.floor((Date.now() - startedTurns.at) / 1000));
  const [seconds, setSeconds] = useState(elapsed);
  useEffect(() => {
    const timer = window.setInterval(() => setSeconds(elapsed()), 1000);
    return () => window.clearInterval(timer);
  });
  return (
    <span role="status" aria-label="正在回复" className="text-[13px] text-muted-foreground">
      {seconds}s
    </span>
  );
}
