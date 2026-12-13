'use client';

import { useEntryEnrichReady } from '@/lib/entry-phase';
import { cn } from '@/lib/utils';
import type { ReplyChoicePayload } from '@miniapp/reply-renderer';
import {
  CHAT_MESSAGE_EDIT_ROUNDS,
  type ChatMessage,
  type GetModelCatalogData,
} from '@miniapp/shared';
import { ChevronDown, Loader2 } from 'lucide-react';
import dynamic from 'next/dynamic';
import { Fragment, useMemo, useRef, type ReactNode } from 'react';
import { useChatMessageScroll } from './use-chat-message-scroll';
import { ChatScrollRail } from './chat-scroll-rail';

import type { AssistantBodyPlan } from '@/lib/text-postprocess/reply-plan';

import { messageThinkingKey, type MessageThinkingMap } from '@/lib/chat-thinking';
import { freeZoneSwitchDividers, type FreeZoneSwitchDivider } from '@/lib/free-zone';
import { ChatFreeZoneDivider } from './chat-free-zone-divider';
import { ChatMessageBubble, ChatTypingBubble } from './chat-message-bubble';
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
  /** 请求已发出但 start 事件还没到，先给个呼吸点 */
  awaitingFirstToken: boolean;
  /** 当前回复一段时间没有新内容 */
  replyStalled?: boolean;
  /** 刚好用完免费额度的那一轮回复下方展示轻提示 */
  /** 畅聊模型今天用满、自动换模型的那一轮回复下方展示轻提示 */
  freeZoneSwitchNotice?: { messageId: string; text: string };
  /** 挂在指定消息下方的操作区 */
  renderFooter?: (message: ChatMessage, tools: ReactNode, editAction: ReactNode) => ReactNode;
  branchFor?: (message: ChatMessage) => { pending: boolean; onBranch: () => void } | undefined;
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
  const {
    messages,
    characterName,
    characterAvatarUrl,
    hasMore,
    loadingEarlier,
    onLoadEarlier,
    awaitingFirstToken,
    replyStalled,
    thinkingByMessage,
    editDisabled = false,
    onEditingChange,
    pure = false,
  } = props;
  const pureTap = usePureSummonTap(pure);
  const latestTurn = Math.max(0, ...messages.map((message) => message.turn_index));
  const switchDividers = useMemo(
    () => freeZoneSwitchDividers(messages, props.freeZoneCatalog),
    [messages, props.freeZoneCatalog]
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
  const { editing, scrollRef, contentRef, handleWheel, handleTouchMove, loadEarlier } = scroll;

  // 行间不留 gap：每条消息自带上下留白，行距由行内 padding 决定（对齐原版 #chat）
  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div
        ref={scrollRef}
        onScroll={scroll.handleScroll}
        onWheel={(event) => {
          handleWheel(event);
          pureTap.onWheel();
        }}
        onTouchStart={scroll.handleTouchStart}
        onTouchMove={(event) => {
          handleTouchMove(event);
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
        <div ref={contentRef}>
          {hasMore ? (
            <div className="flex justify-center pb-2 pt-1">
              <button
                type="button"
                onClick={loadEarlier}
                disabled={loadingEarlier}
                className="flex items-center gap-1.5 rounded-full border border-border px-3 py-1.5 text-[11px] text-muted-foreground transition-colors hover:bg-secondary disabled:opacity-50"
              >
                {loadingEarlier ? <Loader2 className="h-3 w-3 animate-spin" aria-hidden /> : null}
                {loadingEarlier ? '加载中' : '查看更早的消息'}
              </button>
            </div>
          ) : null}

          <MessageRows
            list={props}
            switchDividers={switchDividers}
            latestTurn={latestTurn}
            editing={editing}
            lastId={scroll.last?.id}
            onEditingChange={scroll.handleEditingChange}
          />

          {awaitingFirstToken ? (
            <ChatTypingBubble
              characterName={characterName}
              characterAvatarUrl={characterAvatarUrl}
              stalled={replyStalled}
              pure={pure}
            />
          ) : null}
          {enrichReady && messages.length > 0 ? (
            <ChatGuide
              messages={messages}
              characterId={props.characterId}
              characterName={characterName}
              onQuickSend={props.onQuickSend}
              busy={isChatGuideBusy(messages, editing, editDisabled, awaitingFirstToken)}
            />
          ) : null}
        </div>
      </div>
      <ListOverlays list={props} scroll={scroll} />
    </div>
  );
}

/** 消息区上面浮着的两样：左边缘的对话进度条、右下角的回到最新。 */
function ListOverlays({
  list,
  scroll,
}: {
  list: ChatMessageListProps;
  scroll: ReturnType<typeof useChatMessageScroll>;
}) {
  // 进度条用 ref 读最新的消息和加载函数，流式更新时它自己不重渲染。
  const messagesRef = useRef<readonly ChatMessage[]>(list.messages);
  messagesRef.current = list.messages;
  const loadEarlierRef = useRef(scroll.loadEarlier);
  loadEarlierRef.current = scroll.loadEarlier;
  return (
    <>
      <ChatScrollRail
        scrollRef={scroll.scrollRef}
        contentRef={scroll.contentRef}
        messagesRef={messagesRef}
        loadEarlierRef={loadEarlierRef}
        turnsKey={turnsKeyOf(list.messages)}
        firstId={list.messages[0]?.id}
        hasMore={list.hasMore}
        loadingEarlier={list.loadingEarlier}
        disabled={scroll.editing}
      />
      {scroll.showLatestJump && !scroll.editing ? (
        <LatestJumpButton
          unseen={scroll.hasUnseenReply}
          avatarUrl={list.characterAvatarUrl}
          onClick={scroll.returnToLatest}
        />
      ) : null}
    </>
  );
}

/** 轮次集合的指纹：首轮、末轮、轮数。变了进度条就重新量各轮位置。 */
function turnsKeyOf(messages: readonly ChatMessage[]): string {
  let first = -1;
  let previous = -1;
  let count = 0;
  for (const message of messages) {
    if (message.deleted || message.turn_index === previous) continue;
    previous = message.turn_index;
    if (first < 0) first = previous;
    count += 1;
  }
  return `${first}:${previous}:${count}`;
}

/**
 * 回到最新：平时是无字圆钮；回复有结果了（出完了，或确定不会再出）伸成胶囊、露出她的头像。
 * 看得见的部分 40px，点击区向外各扩 4px。
 */
function LatestJumpButton({
  unseen,
  avatarUrl,
  onClick,
}: {
  unseen: boolean;
  avatarUrl: string | null;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={unseen ? '有新回复，回到最新' : '回到最新'}
      className={cn(
        'chat-latest-jump absolute bottom-3 right-3 z-10 flex items-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        unseen ? 'unseen justify-start gap-[5px] pl-[9px]' : 'justify-center'
      )}
    >
      {!unseen ? null : avatarUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={avatarUrl}
          alt=""
          className="size-[22px] flex-none rounded-full object-cover shadow-[0_0_0_1.5px_hsl(var(--card))]"
        />
      ) : (
        <span className="size-[22px] flex-none rounded-full bg-secondary" aria-hidden />
      )}
      <ChevronDown className="size-5 flex-none" strokeWidth={2} aria-hidden />
    </button>
  );
}

function MessageRows({
  list,
  switchDividers,
  latestTurn,
  editing,
  lastId,
  onEditingChange,
}: {
  list: ChatMessageListProps;
  /** 键是那一轮第一条消息的 id */
  switchDividers: Readonly<Record<string, FreeZoneSwitchDivider>>;
  latestTurn: number;
  editing: boolean;
  lastId?: string;
  onEditingChange: (editing: boolean) => void;
}) {
  const {
    messages,
    editDisabled,
    viewportHeight,
    characterName,
    characterAvatarUrl,
    userAvatarUrl,
    streamingMessageId,
    replyStalled,
    freeZoneSwitchNotice,
    renderFooter,
    branchFor,
    replyPlanFor,
    displayName,
    choiceDisabledFor,
    onChoice,
    detailsDefaultOpen,
    thinkingByMessage,
    pure,
  } = list;
  const visible = messages.filter((message) => !message.deleted);
  return (
    <>
      {visible.map((message, index) => (
        <Fragment key={`${message.id}:${message.revision}`}>
          {/* 每轮开头一个 0 高度锚点，给对话进度条量位置用，不影响排版 */}
          {index === 0 || visible[index - 1]!.turn_index !== message.turn_index ? (
            <div data-chat-turn={message.turn_index} aria-hidden />
          ) : null}
          {switchDividers[message.id] ? (
            <ChatFreeZoneDivider divider={switchDividers[message.id]!} />
          ) : null}
          <ChatMessageBubble
            message={message}
            editable={
              message.turn_index > 0 &&
              message.turn_index > latestTurn - CHAT_MESSAGE_EDIT_ROUNDS &&
              message.status !== 'streaming'
            }
            editDisabled={editDisabled}
            editMenuDisabled={editing}
            viewportHeight={viewportHeight}
            onEditingChange={onEditingChange}
            characterName={characterName}
            characterAvatarUrl={characterAvatarUrl}
            userAvatarUrl={userAvatarUrl}
            streaming={message.id === streamingMessageId || message.status === 'streaming'}
            stalled={replyStalled && message.id === lastId && message.status === 'streaming'}
            freeZoneSwitchNotice={
              freeZoneSwitchNotice?.messageId === message.id ? freeZoneSwitchNotice.text : undefined
            }
            renderFooter={
              renderFooter
                ? (tools, editAction) => renderFooter(message, tools, editAction)
                : undefined
            }
            branch={branchFor?.(message)}
            replyPlan={message.role === 'assistant' ? replyPlanFor?.(message) : undefined}
            displayName={displayName}
            choiceDisabled={choiceDisabledFor?.(message) !== false}
            onChoice={
              onChoice && message.role === 'assistant'
                ? (choice) => onChoice(message, choice)
                : undefined
            }
            detailsDefaultOpen={detailsDefaultOpen}
            thinkingText={thinkingByMessage?.[messageThinkingKey(message)]}
            pure={pure}
          />
        </Fragment>
      ))}
    </>
  );
}
