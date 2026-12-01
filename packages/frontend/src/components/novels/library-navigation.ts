'use client';

import { useEffect } from 'react';
import type { NovelSummary } from '@miniapp/shared';

/**
 * 小说分栏的「回到原处」：
 * - 列表滚动位置存 sessionStorage，从阅读页 / 其他栏目回来时恢复；
 * - 从详情面板进入阅读时记下这本书，返回列表后重新打开它的详情（回到来源）。
 * 存储不可用时静默降级，不影响导航。
 */
const SCROLL_KEY = 'miniapp:novels:scroll:v1';
const REOPEN_KEY = 'miniapp:novels:reopen-detail:v1';
const FILTER_KEY = 'miniapp:novels:filter:v1';

function read(key: string): string | null {
  try {
    return window.sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string | null) {
  try {
    if (value === null) window.sessionStorage.removeItem(key);
    else window.sessionStorage.setItem(key, value);
  } catch {
    // 存储不可用：不记位置
  }
}

/** 只有记下它的那个页面能取（小说页 / 创作收藏），30 分钟后作废 */
type ReturnOrigin = 'novels' | 'liked';
const REOPEN_TTL_MS = 30 * 60_000;

export function rememberDetailForReturn(novel: NovelSummary | null, origin: ReturnOrigin) {
  write(REOPEN_KEY, novel ? JSON.stringify({ novel, origin, at: Date.now() }) : null);
}

export function takeDetailForReturn(origin: ReturnOrigin): NovelSummary | null {
  const raw = read(REOPEN_KEY);
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as { novel?: NovelSummary; origin?: string; at?: number };
    if (value.origin !== origin) return null; // 别的页面记的，留给它
    write(REOPEN_KEY, null);
    const novel = value.novel;
    if (!novel || typeof novel.id !== 'string' || typeof novel.title !== 'string') return null;
    return Date.now() - (value.at ?? 0) < REOPEN_TTL_MS ? novel : null;
  } catch {
    write(REOPEN_KEY, null);
    return null;
  }
}

/** ready 后恢复上次的滚动位置，之后持续记录 */
export function useNovelScrollMemory(ready: boolean) {
  useEffect(() => {
    if (!ready) return;
    const saved = Number(read(SCROLL_KEY));
    if (Number.isFinite(saved) && saved > 0)
      window.scrollTo({ top: saved, left: 0, behavior: 'auto' });
    let frame = 0;
    const onScroll = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => write(SCROLL_KEY, String(Math.round(window.scrollY))));
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('scroll', onScroll);
      write(SCROLL_KEY, String(Math.round(window.scrollY)));
    };
  }, [ready]);
}

/** 当前标签与搜索词：从阅读页 / 其他栏目回来时还是同一份列表，滚动位置才对得上 */
export interface NovelFilter {
  tag: string | null;
  text: string;
}

export function readNovelFilter(): NovelFilter {
  if (typeof window === 'undefined') return { tag: null, text: '' };
  try {
    const value = JSON.parse(read(FILTER_KEY) ?? 'null') as Partial<NovelFilter> | null;
    return {
      tag: typeof value?.tag === 'string' && value.tag ? value.tag : null,
      text: typeof value?.text === 'string' ? value.text : '',
    };
  } catch {
    return { tag: null, text: '' };
  }
}

export function rememberNovelFilter(filter: NovelFilter) {
  write(FILTER_KEY, filter.tag || filter.text ? JSON.stringify(filter) : null);
}

/** 从别的页面（收藏里的详情）点标签：小说页打开时直接是这个标签、从头看 */
export function prepareNovelsAtTag(tag: string) {
  rememberNovelFilter({ tag, text: '' });
  write(SCROLL_KEY, null);
}
