'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, X, type LucideIcon } from 'lucide-react';
import type { ChatMessage } from '@miniapp/shared';
import { findHits, rangeOf, type SearchHit } from '@/lib/advanced-chat/find-in-message';
import { useTelegramBackButton } from '@/lib/telegram';

const HIGHLIGHT = 'advanced-search';
/** 离屏幕远的消息滚过去才画出来，等它这么多帧 */
const REVEAL_FRAMES = 60;

/** 盖在对话上面的搜索条。更早的消息没加载完时一页页往前补，补到的也算进来。 */
export function ConversationSearch({
  messages,
  hasMore,
  loading,
  onLoadEarlier,
  onShow,
  onClose,
}: {
  messages: ChatMessage[];
  hasMore: boolean;
  loading: boolean;
  onLoadEarlier: () => void;
  /** 滚到那条消息，返回它在页面上的位置 */
  onShow: (messageId: string) => HTMLElement | null;
  onClose: () => void;
}) {
  const [query, setQuery] = useState('');
  const [current, setCurrent] = useState<{ query: string; hit: SearchHit } | null>(null);
  const hits = useMemo(() => findHits(messages, query), [messages, query]);
  const at =
    current?.query === query
      ? hits.findIndex(
          ({ messageId, nth }) => messageId === current.hit.messageId && nth === current.hit.nth
        )
      : -1;
  useTelegramBackButton(onClose, 'dialog');

  const cancel = useRef<() => void>(() => undefined);
  useEffect(() => () => cancel.current(), []);
  const show = (hit: SearchHit | undefined) => {
    if (!hit) return;
    cancel.current();
    setCurrent({ query, hit });
    cancel.current = reveal(() => onShow(hit.messageId), query, hit.nth);
  };
  // 换了词、或者往前补到了第一处：先看离现在最近的
  const showLatest = useRef(show);
  showLatest.current = show;
  const lost = hits.length > 0 && at < 0;
  useEffect(() => {
    if (lost) showLatest.current(hits.at(-1));
    else if (!hits.length) cancel.current();
  }, [lost, hits]);

  // 一页没补到新消息就停，断网时不会一直重试
  const triedAt = useRef(-1);
  useEffect(() => {
    if (!query.trim() || !hasMore || loading || triedAt.current === messages.length) return;
    triedAt.current = messages.length;
    onLoadEarlier();
  }, [query, hasMore, loading, messages.length, onLoadEarlier]);

  const status = !query.trim()
    ? ''
    : hits.length
      ? `${at < 0 ? hits.length : at + 1}/${hits.length}`
      : loading
        ? '查找中'
        : '没找到';
  return (
    <div
      role="search"
      className="absolute inset-x-3 top-2 z-10 flex items-center gap-1 rounded-full border border-border bg-card pl-4 pr-1 text-foreground shadow-lg pc:inset-x-[max(0.75rem,calc(50%-26rem))]"
    >
      <input
        autoFocus
        type="text"
        enterKeyHint="search"
        aria-label="搜索这段对话"
        placeholder="搜索这段对话"
        // 拼音还没选字时不找，否则会跟着字母乱跳
        onChange={(event) => {
          if (!(event.nativeEvent as InputEvent).isComposing) setQuery(event.target.value);
        }}
        onCompositionEnd={(event) => setQuery(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.key === 'Escape') onClose();
          if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
          event.preventDefault();
          show(hits[at - 1] ?? hits.at(-1));
        }}
        className="h-11 min-w-0 flex-1 bg-transparent text-[15px] placeholder:text-muted-foreground focus-visible:outline-none"
      />
      <span role="status" className="shrink-0 text-[12px] tabular-nums text-muted-foreground">
        {status}
      </span>
      <SearchButton
        icon={ChevronUp}
        label="上一处"
        disabled={at < 1}
        onClick={() => show(hits[at - 1])}
      />
      <SearchButton
        icon={ChevronDown}
        label="下一处"
        disabled={at < 0 || at >= hits.length - 1}
        onClick={() => show(hits[at + 1])}
      />
      <SearchButton icon={X} label="关闭搜索" onClick={onClose} />
    </div>
  );
}

function SearchButton({
  icon: Icon,
  label,
  disabled,
  onClick,
}: {
  icon: LucideIcon;
  label: string;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className="flex size-10 shrink-0 items-center justify-center rounded-full disabled:opacity-30"
    >
      <Icon className="size-[18px]" aria-hidden />
    </button>
  );
}

/** 先滚到那条消息，等内容画出来再停到那个词上，并标出来。返回的函数撤掉标记。 */
function reveal(open: () => HTMLElement | null, query: string, nth: number): () => void {
  let frame = 0;
  let left = REVEAL_FRAMES;
  const row = open();
  const seek = () => {
    const range = row && rangeOf(row, query, nth);
    const block = range?.startContainer.parentElement;
    if (row && range && block) {
      openPanels(block, row);
      centerRange(range, row);
      mark(range, block);
    } else if (row && left-- > 0) frame = window.requestAnimationFrame(seek);
  };
  seek();
  return () => {
    window.cancelAnimationFrame(frame);
    if (typeof CSS !== 'undefined') CSS.highlights?.delete(HIGHLIGHT);
  };
}

/** 旧系统不能只标一个词；iOS 上直接写在弹性盒里的字也标不出来（实测）。这两种让整块闪一下 */
function mark(range: Range, block: Element): void {
  const marks = typeof Highlight === 'function' ? CSS.highlights : undefined;
  marks?.set(HIGHLIGHT, new Highlight(range));
  if (!marks || /flex|grid/.test(getComputedStyle(block).display))
    block.animate({ backgroundColor: ['#ffd84d', '#ffd84d', 'transparent'] }, 1_600);
}

/** 词在收起的面板里：打开它 */
function openPanels(from: Element | null, row: Element): void {
  let panel = from?.closest('details');
  while (panel && row.contains(panel)) {
    panel.open = true;
    panel = panel.parentElement?.closest('details');
  }
}

/** 一段可能比一屏还长，段落居中了词还在屏幕外 */
function centerRange(range: Range, row: Element): void {
  const viewport = row.closest('.chat-scroll');
  if (!viewport) return;
  const box = viewport.getBoundingClientRect();
  viewport.scrollTop += range.getBoundingClientRect().top - box.top - box.height / 2;
}
