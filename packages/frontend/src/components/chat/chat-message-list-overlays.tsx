'use client';

import { useMemo, useRef } from 'react';
import { ChevronDown, Loader2 } from 'lucide-react';
import type { ChatMessage } from '@miniapp/shared';
import { cn } from '@/lib/utils';
import { ChatScrollRail } from './chat-scroll-rail';
import type { useChatMessageScroll } from './use-chat-message-scroll';
import type { ChatVirtualizerResult } from './use-chat-virtualizer';

export function EarlierMessagesButton({
  loading,
  onLoadEarlier,
}: {
  loading: boolean;
  onLoadEarlier: () => void;
}) {
  return (
    <div className="flex justify-center pb-2 pt-1">
      <button
        type="button"
        onClick={onLoadEarlier}
        disabled={loading}
        className="flex items-center gap-1.5 rounded-full border border-border px-3 py-1.5 text-[11px] text-muted-foreground transition-colors hover:bg-secondary disabled:opacity-50"
      >
        {loading ? <Loader2 className="h-3 w-3 animate-spin" aria-hidden /> : null}
        {loading ? '加载中' : '查看更早的消息'}
      </button>
    </div>
  );
}

/** 消息区上面浮着的两样：左边缘的对话进度条、右下角的回到最新。 */
export function ChatMessageListOverlays({
  messages,
  hasMore,
  loadingEarlier,
  characterAvatarUrl,
  scroll,
  virtualizer,
}: {
  messages: readonly ChatMessage[];
  hasMore: boolean;
  loadingEarlier: boolean;
  characterAvatarUrl: string | null;
  scroll: ReturnType<typeof useChatMessageScroll>;
  virtualizer: ChatVirtualizerResult;
}) {
  // 进度条用 ref 读最新的消息和加载函数，流式更新时它自己不重渲染。
  const messagesRef = useRef<readonly ChatMessage[]>(messages);
  messagesRef.current = messages;
  const loadEarlierRef = useRef(scroll.loadEarlier);
  loadEarlierRef.current = scroll.loadEarlier;
  const turnsKey = useMemo(() => turnsKeyOf(messages), [messages]);
  return (
    <>
      <ChatScrollRail
        scrollRef={scroll.scrollRef}
        contentRef={scroll.contentRef}
        messagesRef={messagesRef}
        loadEarlierRef={loadEarlierRef}
        turnMetricsRef={virtualizer.turnMetricsRef}
        turnsKey={turnsKey}
        firstId={messages[0]?.id}
        hasMore={hasMore}
        loadingEarlier={loadingEarlier}
        disabled={scroll.editing}
      />
      {scroll.showLatestJump && !scroll.editing ? (
        <LatestJumpButton
          unseen={scroll.hasUnseenReply}
          avatarUrl={characterAvatarUrl}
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
export function LatestJumpButton({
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
