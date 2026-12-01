'use client';

import { Search, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';

import { Input } from '@/components/ui/input';

export function useDebounced(value: string, ms: number) {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(value), ms);
    return () => window.clearTimeout(timer);
  }, [value, ms]);
  return debounced;
}

/** 到底部前 600px 自动加载下一页 */
export function LoadMore({ onVisible, active }: { onVisible: () => void; active: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || !active) return;
    const observer = new IntersectionObserver(
      (entries) => entries[0]?.isIntersecting && onVisible(),
      { rootMargin: '600px 0px' }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [onVisible, active]);
  return <div ref={ref} className="h-px" aria-hidden />;
}

/**
 * 搜索框：键盘弹着时点列表或开始滑动先收键盘；清空后焦点留在框里，可以接着输入。
 */
export function SearchBar({
  value,
  onChange,
}: {
  value: string;
  onChange: (value: string) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [focused, setFocused] = useState(false);
  useEffect(() => {
    if (!focused) return;
    const onTouch = (event: TouchEvent) => {
      if (!box.current?.contains(event.target as Node)) input.current?.blur();
    };
    document.addEventListener('touchstart', onTouch, { passive: true });
    return () => document.removeEventListener('touchstart', onTouch);
  }, [focused]);
  return (
    <div ref={box} className="mx-auto w-full max-w-screen-xl px-4 pb-2 pt-2 sm:px-6 lg:px-8">
      <div className="relative">
        <Search
          className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
          aria-hidden
        />
        <Input
          ref={input}
          type="search"
          value={value}
          onChange={(event) => onChange(event.target.value)}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          placeholder="书名或标签"
          aria-label="搜索小说"
          enterKeyHint="search"
          onKeyDown={(event) => event.key === 'Enter' && event.currentTarget.blur()}
          className="h-10 rounded-full border-border bg-card pl-10 pr-10 text-foreground placeholder:text-muted-foreground/70 [&::-webkit-search-cancel-button]:hidden"
        />
        {value ? (
          <button
            type="button"
            onClick={() => {
              onChange('');
              input.current?.focus();
            }}
            aria-label="清空搜索"
            className="absolute right-1 top-1 flex size-8 items-center justify-center rounded-full text-muted-foreground"
          >
            <X className="size-4" aria-hidden />
          </button>
        ) : null}
      </div>
    </div>
  );
}

export function ListState({
  status,
  text,
  actionLabel,
  onAction,
}: {
  status: 'loading' | 'error' | 'empty';
  text?: string;
  actionLabel?: string;
  onAction?: () => void;
}) {
  if (status === 'loading')
    return (
      <div className="space-y-3 px-4 pt-4" role="status" aria-label="正在加载小说">
        {[0, 1, 2, 3].map((i) => (
          <div
            key={i}
            className="h-16 animate-pulse rounded-xl bg-foreground/[0.04] motion-reduce:animate-none"
          />
        ))}
      </div>
    );
  return (
    <div className="px-6 py-14 text-center text-sm text-muted-foreground">
      <p role={status === 'error' ? 'alert' : undefined}>{text}</p>
      {actionLabel && onAction ? (
        <button
          type="button"
          onClick={onAction}
          className="mt-4 min-h-11 rounded-xl border border-border px-5 text-sm text-primary"
        >
          {actionLabel}
        </button>
      ) : null}
    </div>
  );
}

/**
 * 换标签 / 搜索时的位置：已经往下翻过「全部小说」标题，就回到标题处（列表从头看，标签条吸在顶栏下）；
 * 还没翻到那里就不动，不把人甩回页面最上面。顶栏高度随安全区变化，实测。
 */
export function useListAnchor() {
  const heading = useRef<HTMLHeadingElement>(null);
  const [headerHeight, setHeaderHeight] = useState(0);
  useEffect(() => {
    const el = document.querySelector<HTMLElement>('[data-novel-header]');
    if (!el) return;
    const update = () => setHeaderHeight(el.offsetHeight);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const toListStart = useCallback(() => {
    const el = heading.current;
    if (!el) return;
    const anchor = Math.max(0, el.getBoundingClientRect().top + window.scrollY - headerHeight - 8);
    if (window.scrollY > anchor) window.scrollTo({ top: anchor, left: 0, behavior: 'auto' });
  }, [headerHeight]);
  return { heading, headerHeight, toListStart };
}
