'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

import { isNovelLockedError, useNovelChapterQuery } from '@/lib/api/novels';
import { TRIAL_FADE, TrialEnd } from './novel-paywall';
import { READER_TEXT_CLASS } from './reader-text';
import type { ReaderPaywall, ReaderViewProps } from './reader-types';
import { ReaderScrollThumb } from './reader-scroll-thumb';

const TOP_PAD = 64;
const LOAD_AHEAD_PX = 1_200;
const EDGE_PX = 22;

function ScrollChapter({
  novelId,
  no,
  onLoaded,
  paywall,
}: {
  novelId: string;
  no: number;
  onLoaded: (no: number) => void;
  paywall: ReaderPaywall | null;
}) {
  const chapter = useNovelChapterQuery(novelId, no);
  const loaded = Boolean(chapter.data);
  useLayoutEffect(() => {
    if (loaded) onLoaded(no);
  }, [loaded, no, onLoaded]);
  return (
    <section data-chapter={no} className="min-h-[60vh]">
      <h2 className="mb-5 mt-2 text-[1.15em] font-bold tracking-wide">第 {no} 章</h2>
      {chapter.data ? (
        <div className={chapter.data.trial ? TRIAL_FADE : undefined}>
          {chapter.data.paragraphs.map((text, i) => (
            <p key={i} className="mb-[0.9em] indent-[2em]">
              {text}
            </p>
          ))}
        </div>
      ) : isNovelLockedError(chapter.error) && paywall ? (
        <TrialEnd onOpen={paywall.open} />
      ) : chapter.isError ? (
        <div className="py-10 text-center text-sm opacity-70">
          <p>这一章没能加载</p>
          <button
            type="button"
            onClick={() => void chapter.refetch()}
            className="mt-3 min-h-11 rounded-xl border border-current/30 px-5"
          >
            重新加载
          </button>
        </div>
      ) : (
        <p className="py-10 text-center text-sm opacity-50" role="status">
          正在加载…
        </p>
      )}
    </section>
  );
}

/** 从中间某章开始读时，往上翻到头能回到上一章 */
function PrevChapter({ no, onJump }: { no: number; onJump: (chapter: number) => void }) {
  return (
    <button
      type="button"
      onClick={() => onJump(no)}
      className="mb-6 flex min-h-11 w-full items-center justify-center rounded-xl border border-current/20 text-sm opacity-70"
    >
      阅读上一章 · 第 {no} 章
    </button>
  );
}

/** 试读末尾：出现在视野里时通知一次（自动弹解锁弹窗） */
function ScrollTrialEnd({ paywall }: { paywall: ReaderPaywall }) {
  const ref = useRef<HTMLDivElement>(null);
  const { reachedEnd } = paywall;
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) reachedEnd();
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [reachedEnd]);
  return (
    <div ref={ref}>
      <TrialEnd onOpen={paywall.open} />
    </div>
  );
}

/** 底部：没读完提示自动接下一章；读完给返回；只能试读时换成解锁入口 */
function ScrollEnd({
  finished,
  loaded,
  onExit,
  paywall,
}: {
  finished: boolean;
  /** 最后一章已加载：试读入口要等正文出来，否则一打开就在视野里、立刻弹窗 */
  loaded: boolean;
  onExit: () => void;
  paywall: ReaderPaywall | null;
}) {
  if (!finished) return <p className="py-9 text-center text-xs opacity-50">— 下一章自动接上 —</p>;
  if (paywall) return loaded ? <ScrollTrialEnd paywall={paywall} /> : null;
  return (
    <div className="flex flex-col items-center gap-4 py-9 text-xs">
      <p className="opacity-50">— 全书完 —</p>
      <button
        type="button"
        onClick={onExit}
        className="min-h-11 rounded-xl border border-current/30 px-6 text-sm"
      >
        返回
      </button>
    </div>
  );
}

/** 左边缘右滑退出：跟手，过三分之一宽度退出，否则弹回 */
function useEdgeSwipe(root: React.RefObject<HTMLDivElement | null>, onExit: () => void) {
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    let startX: number | null = null;
    let dx = 0;
    const onStart = (event: TouchEvent) => {
      const touch = event.touches[0];
      startX =
        touch && touch.clientX <= EDGE_PX && event.touches.length === 1 ? touch.clientX : null;
      dx = 0;
    };
    const onMove = (event: TouchEvent) => {
      const touch = event.touches[0];
      if (startX === null || !touch) return;
      dx = Math.max(0, touch.clientX - startX);
      if (dx > 6) event.preventDefault();
      el.style.transition = 'none';
      el.style.transform = `translateX(${dx}px)`;
    };
    const onEnd = () => {
      if (startX === null) return;
      startX = null;
      el.style.transition = 'transform 220ms cubic-bezier(0.2,0.8,0.2,1)';
      if (dx > el.offsetWidth / 3) {
        el.style.transform = 'translateX(100%)';
        window.setTimeout(onExit, 200);
      } else el.style.transform = '';
    };
    el.addEventListener('touchstart', onStart, { passive: true });
    el.addEventListener('touchmove', onMove, { passive: false });
    el.addEventListener('touchend', onEnd);
    el.addEventListener('touchcancel', onEnd);
    return () => {
      el.removeEventListener('touchstart', onStart);
      el.removeEventListener('touchmove', onMove);
      el.removeEventListener('touchend', onEnd);
      el.removeEventListener('touchcancel', onEnd);
    };
  }, [root, onExit]);
}

/** 视野顶部所在的章与章内位置（0–1） */
function readLocation(el: HTMLElement): { chapter: number; position: number } | null {
  const sections = el.querySelectorAll<HTMLElement>('[data-chapter]');
  let current: HTMLElement | null = null;
  for (const section of sections)
    if (section.offsetTop - TOP_PAD <= el.scrollTop + 40) current = section;
  current ??= sections[0] ?? null;
  if (!current) return null;
  const position = (el.scrollTop + TOP_PAD - current.offsetTop) / current.offsetHeight;
  return { chapter: Number(current.dataset.chapter), position: Math.min(1, Math.max(0, position)) };
}

/** 上下滚动：一章读完自动接下一章 */
export function ReaderScrollView(props: ReaderViewProps) {
  const {
    novelId,
    chapterCount,
    start,
    settings,
    onLocation,
    onReading,
    onTapCenter,
    onExit,
    onJump,
    paywall,
  } = props;
  const box = useRef<HTMLDivElement>(null);
  const [range, setRange] = useState({ first: start.chapter, last: start.chapter });
  const loadedRef = useRef(new Set<number>());
  const restoreRef = useRef<{ chapter: number; position: number } | null>(start);
  const openedAt = useRef(0);
  useEdgeSwipe(box, onExit);

  // 只在真正跳章时重置（首次挂载已按 start 初始化）
  const seenSeq = useRef(start.seq);
  useEffect(() => {
    if (start.seq === seenSeq.current) return;
    seenSeq.current = start.seq;
    setRange({ first: start.chapter, last: start.chapter });
    loadedRef.current = new Set();
    restoreRef.current = { chapter: start.chapter, position: start.position };
    if (box.current) box.current.scrollTop = 0;
  }, [start]);

  // 改字号 / 行距后保持章内位置
  const lastLocation = useRef({ chapter: start.chapter, position: start.position });
  const restore = useCallback((no: number) => {
    const target = restoreRef.current;
    const el = box.current;
    if (!target || target.chapter !== no || !el) return;
    const section = el.querySelector<HTMLElement>(`[data-chapter="${no}"]`);
    if (!section) return;
    el.scrollTop = Math.max(
      0,
      section.offsetTop + section.offsetHeight * target.position - TOP_PAD
    );
    restoreRef.current = null;
    openedAt.current = performance.now();
  }, []);
  useLayoutEffect(() => {
    restoreRef.current = lastLocation.current;
    if (loadedRef.current.has(lastLocation.current.chapter)) restore(lastLocation.current.chapter);
  }, [restore, settings.fontSize, settings.lineHeight]);

  const [lastLoaded, setLastLoaded] = useState(0);
  const onLoaded = useCallback(
    (no: number) => {
      loadedRef.current.add(no);
      setLastLoaded((n) => Math.max(n, no));
      restore(no);
    },
    [restore]
  );

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    let lastTop = el.scrollTop;
    let frame = 0;
    const measure = () => {
      const at = readLocation(el);
      if (at) {
        lastLocation.current = at;
        onLocation(at.chapter, at.position);
      }
      setRange((r) =>
        el.scrollHeight - el.scrollTop - el.clientHeight < LOAD_AHEAD_PX &&
        r.last < chapterCount &&
        loadedRef.current.has(r.last)
          ? { ...r, last: r.last + 1 }
          : r
      );
    };
    const onScroll = () => {
      const dt = el.scrollTop - lastTop;
      lastTop = el.scrollTop;
      if (dt > 6 && performance.now() - openedAt.current > 400) onReading();
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measure);
    };
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      el.removeEventListener('scroll', onScroll);
    };
  }, [chapterCount, onLocation, onReading]);

  const chapters = Array.from({ length: range.last - range.first + 1 }, (_, i) => range.first + i);
  return (
    <>
      <div
        ref={box}
        onClick={(event) => {
          if (!(event.target as Element).closest('button,a')) onTapCenter();
        }}
        className={`absolute inset-0 overflow-y-auto overscroll-contain px-[22px] pb-32 pt-16 text-justify ${READER_TEXT_CLASS} [scrollbar-width:none] [&::-webkit-scrollbar]:hidden`}
        style={{ fontSize: settings.fontSize, lineHeight: settings.lineHeight }}
      >
        {range.first > 1 ? <PrevChapter no={range.first - 1} onJump={onJump} /> : null}
        {chapters.map((no) => (
          <ScrollChapter key={no} novelId={novelId} no={no} onLoaded={onLoaded} paywall={paywall} />
        ))}
        <ScrollEnd
          finished={range.last >= chapterCount}
          loaded={lastLoaded >= chapterCount}
          onExit={onExit}
          paywall={paywall}
        />
      </div>
      <ReaderScrollThumb box={box} pinned={props.chromeVisible} />
    </>
  );
}
