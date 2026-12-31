'use client';

import { useEntryEnrichReady } from '@/lib/entry-phase';
import { cn } from '@/lib/utils';
import { ReplySharedStyles, type ReplyChoicePayload } from '@miniapp/reply-renderer';
import {
  CHAT_MESSAGE_EDIT_ROUNDS,
  type ChatMessage,
  type GetModelCatalogData,
} from '@miniapp/shared';
import dynamic from 'next/dynamic';
import { useMemo, type ReactNode } from 'react';
import { useChatMessageScroll } from './use-chat-message-scroll';
import { ChatMessageListOverlays, EarlierMessagesButton } from './chat-message-list-overlays';

import type { AssistantBodyPlan } from '@/lib/text-postprocess/reply-plan';

import { messageThinkingKey, type MessageThinkingMap } from '@/lib/chat-thinking';
import { freeZoneSwitchDividers, type FreeZoneSwitchDivider } from '@/lib/free-zone';
import { ChatFreeZoneDivider } from './chat-free-zone-divider';
import {
  ChatMessageActionDialog,
  useChatMessageActions,
  useMessageListMenuTarget,
} from './chat-message-action-dialog';
import { ChatMessageBubble, ChatTypingBubble } from './chat-message-bubble';
import { ChatMessageInlineEditor } from './chat-message-editing';
import { useChatVirtualizer, type ChatVirtualizerResult } from './use-chat-virtualizer';
import { usePureSummonTap } from './use-pure-summon-tap';
const ChatGuide = dynamic(
  () => import('@/components/onboarding/chat-guide').then((module) => module.ChatGuide),
  { ssr: false }
);

interface ChatMessageListProps {
  /** 已按 turn_index 升序，包含正在流式写入的那条 */
  messages: ChatMessage[];
  characterId?: string;
  characterName: string;
  onQuickSend?: (text: string) => void;
  characterAvatarUrl: string | null;
  userAvatarUrl: string | null;
  hasMore: boolean;
  loadingEarlier: boolean;
  onLoadEarlier: () => void;
  /** 贴底且空闲时超长历史温和裁剪回调（仅裁剪最老整轮并保留上翻重拉入口） */
  onTrimHistory?: () => void;
  /** 请求已发出但 start 事件还没到，先给个呼吸点 */
  awaitingFirstToken: boolean;
  /** 当前回复一段时间没有新内容 */
  replyStalled?: boolean;
  /** 刚好用完免费额度的那一轮回复下方展示轻提示 */
  /** 畅聊模型今天用满、自动换模型的那一轮回复下方展示轻提示 */
  freeZoneSwitchNotice?: { messageId: string; text: string };
  /** 挂在指定消息下方的操作区 */
  renderFooter?: (
    message: ChatMessage,
    tools: ReactNode,
    editAction: ReactNode,
    regenerate?: { show: boolean; disabled: boolean }
  ) => ReactNode;
  canRegenerate?: boolean;
  regenerateDisabled?: boolean;
  canBranchMessage?: (message: ChatMessage) => boolean;
  branchingMessageId?: string | null;
  onBranchMessage?: (message: ChatMessage) => void;
  streamingMessageId?: string | null;
  displayName?: string;
  replyPlanFor?: (message: ChatMessage) => AssistantBodyPlan;
  choiceDisabledFor?: (message: ChatMessage) => boolean;
  onChoice?: (message: ChatMessage, choice: ReplyChoicePayload) => void;
  detailsDefaultOpen?: Readonly<Record<string, boolean>>;
  thinkingByMessage?: MessageThinkingMap;
  editDisabled?: boolean;
  viewportHeight?: number | null;
  onEditingChange?: (editing: boolean) => void;
  /** 模型目录：用来在「免费 → 付费」那一轮前加分隔线 */
  freeZoneCatalog?: GetModelCatalogData;
  /** 对话页纯净模式：收起头像名字、思考和消息操作，轻点消息区叫出菜单 */
  pure?: boolean;
  /** 历史最上面（没有更早消息时）挂一行，如续章来源 */
  topSlot?: ReactNode;
  /** 消息最下面挂一块，如接手续章后的「TA 还这样玩」 */
  bottomSlot?: ReactNode;
}

function isChatGuideBusy(
  messages: readonly ChatMessage[],
  editing: boolean,
  editDisabled: boolean | undefined,
  awaitingFirstToken: boolean
): boolean {
  return Boolean(
    editing || editDisabled || awaitingFirstToken || messages.some((m) => m.status === 'streaming')
  );
}

export function ChatMessageList(props: ChatMessageListProps) {
  const enrichReady = useEntryEnrichReady();
  const state = useChatMessageListController(props);
  const {
    messages,
    characterName,
    characterAvatarUrl,
    hasMore,
    loadingEarlier,
    awaitingFirstToken,
    replyStalled,
    editDisabled = false,
    pure = false,
  } = props;
  const {
    pureTap,
    visibleMessages,
    latestTurn,
    switchDividers,
    scroll,
    messageActions,
    virtualizer,
    menuTarget,
  } = state;

  // 行间不留 gap：每条消息自带上下留白，行距由行内 padding 决定（对齐原版 #chat）
  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <ReplySharedStyles />
      <div
        ref={scroll.scrollRef}
        onScroll={scroll.handleScroll}
        onWheel={(event) => {
          scroll.handleWheel(event);
          pureTap.onWheel();
        }}
        onTouchStart={scroll.handleTouchStart}
        onTouchMove={(event) => {
          scroll.handleTouchMove(event);
          pureTap.onTouchMove(event);
        }}
        onPointerDown={pureTap.onPointerDown}
        onClick={pureTap.onClick}
        // 纯净模式顶栏收起，消息区自己让出刘海/状态栏的安全区。
        className={cn(
          'chat-scroll-area min-h-0 flex-1 overflow-y-auto overscroll-contain pb-2',
          pure ? 'pt-[calc(env(safe-area-inset-top)+0.75rem)]' : 'pt-3'
        )}
      >
        <div ref={scroll.contentRef} className="pc:mx-auto pc:max-w-[50rem]">
          {hasMore ? (
            <EarlierMessagesButton loading={loadingEarlier} onLoadEarlier={scroll.loadEarlier} />
          ) : (
            props.topSlot
          )}

          <MessageRows
            list={props}
            visible={visibleMessages}
            switchDividers={switchDividers}
            latestTurn={latestTurn}
            editing={scroll.editing}
            lastId={scroll.last?.id}
            actions={messageActions}
            virtualizer={virtualizer}
          />

          {awaitingFirstToken ? (
            <ChatTypingBubble
              characterName={characterName}
              characterAvatarUrl={characterAvatarUrl}
              stalled={replyStalled}
              pure={pure}
            />
          ) : null}
          {props.bottomSlot}
          {enrichReady && messages.length > 0 ? (
            <ChatGuide
              messages={messages}
              characterId={props.characterId}
              characterName={characterName}
              onQuickSend={props.onQuickSend}
              busy={isChatGuideBusy(messages, scroll.editing, editDisabled, awaitingFirstToken)}
            />
          ) : null}
        </div>
      </div>
      <ChatMessageListOverlays
        messages={messages}
        hasMore={hasMore}
        loadingEarlier={loadingEarlier}
        characterAvatarUrl={characterAvatarUrl}
        scroll={scroll}
        virtualizer={virtualizer}
      />
      <ChatMessageActionDialog
        target={menuTarget}
        mode={messageActions.menuState?.mode ?? null}
        disabled={editDisabled}
        pending={messageActions.pending}
        error={messageActions.error}
        editing={messageActions.editing}
        onClose={messageActions.closeMenu}
        onModeChange={messageActions.setMenuMode}
        onStartEdit={messageActions.startInlineEdit}
        onBranch={messageActions.triggerBranch}
        onConfirmDelete={(message) => void messageActions.confirmDelete(message)}
      />
    </div>
  );
}

function useChatMessageListController(props: ChatMessageListProps) {
  const {
    messages,
    hasMore,
    loadingEarlier,
    onLoadEarlier,
    awaitingFirstToken,
    thinkingByMessage,
    editDisabled = false,
    onEditingChange,
    pure = false,
  } = props;
  const pureTap = usePureSummonTap(pure);
  const { visibleMessages, latestTurn, switchDividers } = useMessageListDerived(
    messages,
    props.freeZoneCatalog
  );
  const scroll = useChatMessageScroll({
    messages,
    hasMore,
    loadingEarlier,
    onLoadEarlier,
    awaitingFirstToken,
    thinkingByMessage,
    onEditingChange,
  });
  const messageActions = useChatMessageActions({
    messages,
    editDisabled,
    onEditingChange: scroll.handleEditingChange,
    onBranch: props.onBranchMessage,
  });
  const virtualizer = useChatVirtualizer({
    scrollRef: scroll.scrollRef,
    messages,
    visibleMessages,
    atBottom: !scroll.showLatestJump,
    stickToBottomRef: scroll.stickToBottomRef,
    hasMore,
    editing: scroll.editing,
    awaitingFirstToken,
    streamingMessageId: props.streamingMessageId,
    editingMessageId: messageActions.editingMessageId,
    onTrimHistory: props.onTrimHistory,
  });
  const menuTarget = useMessageListMenuTarget({
    menuMessageId: messageActions.menuState?.messageId ?? null,
    visibleMessages,
    latestTurn,
    canBranchMessage: props.canBranchMessage,
    branchingMessageId: props.branchingMessageId,
  });
  return {
    pureTap,
    visibleMessages,
    latestTurn,
    switchDividers,
    scroll,
    messageActions,
    virtualizer,
    menuTarget,
  };
}

function useMessageListDerived(messages: ChatMessage[], freeZoneCatalog?: GetModelCatalogData) {
  const visibleMessages = useMemo(() => messages.filter((message) => !message.deleted), [messages]);
  const latestTurn = useMemo(
    () =>
      messages.reduce((max, message) => (message.turn_index > max ? message.turn_index : max), 0),
    [messages]
  );
  const switchDividers = useMemo(
    () => freeZoneSwitchDividers(messages, freeZoneCatalog),
    [messages, freeZoneCatalog]
  );
  return { visibleMessages, latestTurn, switchDividers };
}

function MessageRows({
  list,
  visible,
  switchDividers,
  latestTurn,
  editing,
  lastId,
  actions,
  virtualizer,
}: {
  list: ChatMessageListProps;
  visible: readonly ChatMessage[];
  /** 键是那一轮第一条消息的 id */
  switchDividers: Readonly<Record<string, FreeZoneSwitchDivider>>;
  latestTurn: number;
  editing: boolean;
  lastId?: string;
  actions: ReturnType<typeof useChatMessageActions>;
  virtualizer: ChatVirtualizerResult;
}) {
  const containerStyle = virtualizer.isFallback
    ? undefined
    : { height: `${virtualizer.totalSize}px`, position: 'relative' as const, width: '100%' };

  return (
    <div ref={virtualizer.listRef} style={containerStyle}>
      {virtualizer.rows.map((row) => {
        const message = visible[row.index];
        if (!message) return null;
        const isTurnStart =
          row.index === 0 || visible[row.index - 1]!.turn_index !== message.turn_index;
        return (
          <VirtualMessageRow
            key={row.key}
            row={row}
            message={message}
            isTurnStart={isTurnStart}
            divider={switchDividers[message.id]}
            latestTurn={latestTurn}
            editing={editing}
            lastId={lastId}
            actions={actions}
            list={list}
            measureElement={virtualizer.measureElement}
          />
        );
      })}
    </div>
  );
}

function VirtualMessageRow({
  row,
  message,
  isTurnStart,
  divider,
  latestTurn,
  editing,
  lastId,
  actions,
  list,
  measureElement,
}: {
  row: ChatVirtualizerResult['rows'][number];
  message: ChatMessage;
  isTurnStart: boolean;
  divider: FreeZoneSwitchDivider | undefined;
  latestTurn: number;
  editing: boolean;
  lastId?: string;
  actions: ReturnType<typeof useChatMessageActions>;
  list: ChatMessageListProps;
  measureElement: ChatVirtualizerResult['measureElement'];
}) {
  const editable =
    message.turn_index > 0 &&
    message.turn_index > latestTurn - CHAT_MESSAGE_EDIT_ROUNDS &&
    message.status !== 'streaming';
  const isInlineEditing = actions.editingMessageId === message.id;
  const isLast = message.id === lastId;
  const rowStyle = row.fallback
    ? undefined
    : {
        position: 'absolute' as const,
        top: 0,
        left: 0,
        width: '100%',
        transform: `translateY(${row.start}px)`,
      };
  return (
    <div data-index={row.index} ref={row.fallback ? undefined : measureElement} style={rowStyle}>
      {isTurnStart ? <div data-chat-turn={message.turn_index} aria-hidden /> : null}
      {divider ? <ChatFreeZoneDivider divider={divider} /> : null}
      <ChatMessageBubble
        message={message}
        editable={editable}
        editDisabled={Boolean(editable && list.editDisabled)}
        editMenuDisabled={Boolean(editable && editing)}
        actionPending={Boolean(editable && actions.pending)}
        canBranch={Boolean(list.canBranchMessage?.(message))}
        branchPending={list.branchingMessageId === message.id}
        onOpenMenu={actions.openMenu}
        onStartEdit={actions.startInlineEdit}
        inlineEditor={
          isInlineEditing ? (
            <ChatMessageInlineEditor
              key={message.id}
              message={message}
              enabled={editable}
              disabled={Boolean(list.editDisabled)}
              viewportHeight={list.viewportHeight}
              pending={actions.pending}
              error={actions.error}
              onValidationError={actions.setError}
              onSave={(content, version) => void actions.submitEdit(message, content, version)}
              onCancel={actions.cancelInlineEdit}
            />
          ) : undefined
        }
        characterName={list.characterName}
        characterAvatarUrl={list.characterAvatarUrl}
        userAvatarUrl={list.userAvatarUrl}
        streaming={message.id === list.streamingMessageId || message.status === 'streaming'}
        stalled={Boolean(list.replyStalled && isLast && message.status === 'streaming')}
        freeZoneSwitchNotice={
          list.freeZoneSwitchNotice?.messageId === message.id
            ? list.freeZoneSwitchNotice.text
            : undefined
        }
        renderFooter={list.renderFooter}
        showRegenerate={Boolean(list.canRegenerate && isLast)}
        regenerateDisabled={Boolean(list.regenerateDisabled && isLast)}
        replyPlan={message.role === 'assistant' ? list.replyPlanFor?.(message) : undefined}
        displayName={list.displayName}
        choiceDisabled={list.choiceDisabledFor?.(message) !== false}
        onMessageChoice={message.role === 'assistant' ? list.onChoice : undefined}
        detailsDefaultOpen={list.detailsDefaultOpen}
        sharedReplyStyles
        thinkingText={list.thinkingByMessage?.[messageThinkingKey(message)]}
        pure={list.pure}
      />
    </div>
  );
}
