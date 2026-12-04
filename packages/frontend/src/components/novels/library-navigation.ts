'use client';

import { useEffect } from 'react';
import type { NovelFeedZone } from '@miniapp/shared';

/**
 * 小说分栏的「回到原处」：列表滚动位置与筛选存 sessionStorage，从阅读页 / 其他栏目回来时恢复。
 * 不重开详情面板：读完返回就是列表，自动弹出详情会打断用户。
 * 存储不可用时静默降级，不影响导航。
 */
const SCROLL_KEY = 'miniapp:novels:scroll:v1';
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

/** 当前专区、标签与搜索词：从阅读页 / 其他栏目回来时还是同一份列表，滚动位置才对得上。默认免费畅读 */
export interface NovelFilter {
  zone: NovelFeedZone;
  tag: string | null;
  text: string;
}

const DEFAULT_FILTER: NovelFilter = { zone: 'free', tag: null, text: '' };

export function readNovelFilter(): NovelFilter {
  if (typeof window === 'undefined') return DEFAULT_FILTER;
  try {
    const value = JSON.parse(read(FILTER_KEY) ?? 'null') as Partial<NovelFilter> | null;
    return {
      zone: value?.zone === 'popular' ? 'popular' : 'free',
      tag: typeof value?.tag === 'string' && value.tag ? value.tag : null,
      text: typeof value?.text === 'string' ? value.text : '',
    };
  } catch {
    return DEFAULT_FILTER;
  }
}

export function rememberNovelFilter(filter: NovelFilter) {
  const isDefault = filter.zone === 'free' && !filter.tag && !filter.text;
  write(FILTER_KEY, isDefault ? null : JSON.stringify(filter));
}

/**
 * 小说栏分「小说 | 影像」两边：记住上次停在哪边，下次点底栏「小说」直接回去。
 * 跨会话记住，所以用 localStorage；读不到一律回小说。
 */
export type NovelsSection = 'novels' | 'images';

const SECTION_KEY = 'miniapp:novels:section:v1';

export const NOVELS_SECTION_HREF: Record<NovelsSection, string> = {
  novels: '/novels',
  images: '/create',
};

export function readNovelsSection(): NovelsSection {
  try {
    return window.localStorage.getItem(SECTION_KEY) === 'images' ? 'images' : 'novels';
  } catch {
    return 'novels';
  }
}

export function rememberNovelsSection(section: NovelsSection) {
  try {
    if (section === 'novels') window.localStorage.removeItem(SECTION_KEY);
    else window.localStorage.setItem(SECTION_KEY, section);
  } catch {
    // 存储不可用：下次仍回小说
  }
}

/** 从别的页面（收藏里的详情）点标签：小说页打开时直接是这个标签、从头看 */
export function prepareNovelsAtTag(tag: string) {
  rememberNovelFilter({ zone: 'free', tag, text: '' });
  write(SCROLL_KEY, null);
}
