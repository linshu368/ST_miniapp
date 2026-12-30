'use client';

import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { Atom, ChevronDown, Loader2 } from 'lucide-react';
import { cn } from '@/lib/utils';

/** 想得比这久就换一句话，免得以为卡住了 */
const LONG_THINKING_SECONDS = 30;

/**
 * 回复开头的思考这一行，默认收起。turn 有值 = 还没出正文：转圈加计时，从发出去那一刻就有，
 * 模型不给思考过程时也照样显示；没有值 = 想完了，只留一个能点开的「思考过程」。
 */
export function AdvancedThinking({ text, turn }: { text?: string; turn?: string }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const active = turn !== undefined;
  const label = active ? <ThinkingClock turn={turn} /> : '思考过程';
  const row = 'flex min-h-10 w-full items-center gap-2 text-left text-[12.5px]';
  // 底色可能是作者定的，字色跟着气泡走才看得清
  return (
    <section className={cn('opacity-75 sentry-mask', !active && 'mb-1.5')}>
      {active ? (
        <span role="status" className="sr-only">
          正在思考
        </span>
      ) : null}
      {text ? (
        <button
          type="button"
          aria-expanded={open}
          aria-controls={id}
          onClick={() => setOpen(!open)}
          className={cn(
            row,
            'rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50'
          )}
        >
          <ThinkingIcon active={active} />
          {label}
          <ChevronDown
            className={cn(
              'size-3.5 shrink-0 transition-transform motion-reduce:transition-none',
              open && 'rotate-180'
            )}
            aria-hidden
          />
        </button>
      ) : (
        <div className={row}>
          <ThinkingIcon active={active} />
          {label}
        </div>
      )}
      {open && text ? <ThinkingText id={id} text={text} live={active} /> : null}
    </section>
  );
}

function ThinkingIcon({ active }: { active: boolean }) {
  return active ? (
    <Loader2 className="size-3.5 shrink-0 animate-spin" aria-hidden />
  ) : (
    <Atom className="size-3.5 shrink-0" strokeWidth={1.6} aria-hidden />
  );
}

/** 同一轮里从等待气泡换到回复气泡，不重新计时 */
const startedTurns = { turn: '', at: 0 };
function ThinkingClock({ turn }: { turn: string }) {
  if (startedTurns.turn !== turn) Object.assign(startedTurns, { turn, at: Date.now() });
  const elapsed = () => Math.max(0, Math.floor((Date.now() - startedTurns.at) / 1000));
  const [seconds, setSeconds] = useState(elapsed);
  useEffect(() => {
    const timer = window.setInterval(() => setSeconds(elapsed()), 1000);
    return () => window.clearInterval(timer);
  });
  return (
    <span>
      {seconds < LONG_THINKING_SECONDS ? '正在思考' : '内容较多，还在思考'}
      <span className="tabular-nums"> · {seconds} 秒</span>
    </span>
  );
}

/** 还在想的时候跟着最新一句，玩家往上翻了就不拽回来 */
function ThinkingText({ id, text, live }: { id: string; text: string; live: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const follow = useRef(live);
  useLayoutEffect(() => {
    if (ref.current && live && follow.current) ref.current.scrollTop = ref.current.scrollHeight;
  }, [text, live]);
  return (
    <div
      id={id}
      ref={ref}
      onScroll={({ currentTarget: node }) => {
        follow.current = node.scrollHeight - node.scrollTop - node.clientHeight < 24;
      }}
      tabIndex={0}
      aria-label="思考内容"
      className="chat-scroll-area mb-2 max-h-40 overflow-y-auto overscroll-contain border-l border-current pl-3 pr-1 text-[12px] leading-[1.8] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-border"
    >
      <p className="whitespace-pre-wrap break-words [overflow-wrap:anywhere]">{text}</p>
    </div>
  );
}
