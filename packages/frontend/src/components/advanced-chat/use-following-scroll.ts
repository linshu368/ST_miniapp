'use client';

import { useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import { useChatMessageScroll } from '@/components/chat/use-chat-message-scroll';
import type { ChatPageModel } from '@/hooks/use-chat-page';

/** 续写时在新内容上面留一点原文，接得上 */
const CONTINUED_LEAD_PX = 96;

/**
 * 大世界卡的回复动辄十几屏：玩家自己发起的每一轮（发送、继续剧情、续写、重新生成）先回到最新，
 * 回复的开头顶到屏幕上沿就停住，从头往下读，不跟到末尾。往下翻过开头就全由玩家自己翻。
 */
export function useFollowingScroll(
  streaming: ChatPageModel['turn']['streaming'],
  options: Omit<Parameters<typeof useChatMessageScroll>[0], 'followLimit'>
) {
  const last = options.messages.at(-1);
  const requestId = streaming?.requestId;
  const turn = {
    /** 新内容已经开始写在最后一条回复里（写完了也算） */
    replying: last?.role === 'assistant' && !options.awaitingFirstToken,
    writing: last?.status === 'streaming',
    /** 续写：新内容接在原回复后面，开头要从原文末尾算起 */
    continued: streaming?.prefix !== undefined,
  };
  const latest = useRef(turn);
  latest.current = turn;
  /** 这一轮停在开头；null = 不停，跟普通聊天一样跟到最底 */
  const hold = useRef<{ rowHeight: number; skip: number } | null>(null);
  /** 玩家正自己往下读这一条：还没读到底就不要拽着走 */
  const reading = useRef(false);

  const followLimit = useCallback((viewport: HTMLElement): number | null => {
    const { replying, continued } = latest.current;
    const row = lastRow(viewport);
    if (!hold.current || !replying || !row) return null;
    if (continued) hold.current.skip = Math.max(0, hold.current.rowHeight - CONTINUED_LEAD_PX);
    return startOf(viewport, row) + hold.current.skip;
  }, []);
  const scroll = useChatMessageScroll({ ...options, followLimit });
  const { scrollRef, stickToBottomRef } = scroll;
  useLayoutEffect(() => scroll.absorbShrink());

  const toLatest = useRef(scroll.returnToLatest);
  toLatest.current = scroll.returnToLatest;
  useEffect(() => {
    if (!requestId) return;
    const row = scrollRef.current && lastRow(scrollRef.current);
    hold.current = { rowHeight: row?.offsetHeight ?? 0, skip: 0 };
    reading.current = false;
    toLatest.current();
  }, [requestId, scrollRef]);

  const handleScroll = () => {
    scroll.handleScroll();
    const viewport = scrollRef.current;
    if (!viewport) return;
    const limit = followLimit(viewport);
    if (limit !== null && viewport.scrollTop > limit + 2) {
      hold.current = null;
      reading.current = true;
    }
    if (!reading.current) return;
    const below = viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight;
    if (below > 4 && latest.current.writing) stickToBottomRef.current = false;
    else reading.current = false;
  };

  /** 点右下角的箭头：在往上翻旧内容时先到这一条的开头，已经在读这一条就去末尾 */
  const jumpToLatest = () => {
    const viewport = scrollRef.current;
    const row = viewport && lastRow(viewport);
    const above = viewport && row && viewport.scrollTop < startOf(viewport, row) - 2;
    const fresh = latest.current.writing || scroll.hasUnseenReply;
    hold.current = above && fresh && latest.current.replying ? { rowHeight: 0, skip: 0 } : null;
    reading.current = false;
    scroll.returnToLatest();
  };

  return { ...scroll, handleScroll, jumpToLatest };
}

function lastRow(viewport: HTMLElement): HTMLElement | null {
  const rows = viewport.querySelectorAll<HTMLElement>(':scope > div > [data-message-row]');
  return rows[rows.length - 1] ?? null;
}

const startOf = (viewport: HTMLElement, row: HTMLElement): number =>
  viewport.scrollTop + row.getBoundingClientRect().top - viewport.getBoundingClientRect().top;
