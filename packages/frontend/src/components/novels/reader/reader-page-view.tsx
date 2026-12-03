'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

import { isNovelLockedError, useNovelChapterQuery } from '@/lib/api/novels';
import { TrialEnd } from './novel-paywall';
import { READER_TEXT_CLASS } from './reader-text';
import type { ReaderViewProps } from './reader-types';

const GAP = 44;
const FLIP_RATIO = 0.18;

interface Paging {
  chapter: number;
  page: number;
  pages: number;
}

const ratioOf = (p: Paging) => (p.pages > 1 ? p.page / (p.pages - 1) : 0);

/** 横滑跟手翻页 + 点按分区（左上一页 / 右下一页 / 中间菜单） */
function usePageGestures(
  width: () => number,
  actions: { next: () => void; prev: () => void; onReading: () => void; onTapCenter: () => void }
) {
  const [dragX, setDragX] = useState(0);
  const gesture = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const handlers = {
    onPointerDown: (event: React.PointerEvent) => {
      // 页内按钮（重试、试读入口）自己处理点击：不抢指针，否则点击会落到翻页区
      if ((event.target as Element).closest('button')) return;
      gesture.current = { x: event.clientX, y: event.clientY, moved: false };
      event.currentTarget.setPointerCapture(event.pointerId);
    },
    onPointerMove: (event: React.PointerEvent) => {
      const g = gesture.current;
      if (!g) return;
      const dx = event.clientX - g.x;
      if (!g.moved && Math.abs(dx) > 8 && Math.abs(dx) > Math.abs(event.clientY - g.y))
        g.moved = true;
      if (g.moved) setDragX(dx);
    },
    onPointerUp: (event: React.PointerEvent) => {
      const g = gesture.current;
      gesture.current = null;
      if (!g) return;
      setDragX(0);
      if (g.moved) {
        const dx = event.clientX - g.x;
        if (Math.abs(dx) > width() * FLIP_RATIO) (dx < 0 ? actions.next : actions.prev)();
        actions.onReading();
        return;
      }
      const rect = event.currentTarget.getBoundingClientRect();
      const fx = (event.clientX - rect.left) / rect.width;
      if (fx > 1 / 3 && fx < 2 / 3) return actions.onTapCenter();
      (fx <= 1 / 3 ? actions.prev : actions.next)();
      actions.onReading();
    },
    onPointerCancel: () => {
      gesture.current = null;
      setDragX(0);
    },
  };
  return { dragX, handlers };
}

/** 分页布局：CSS 多栏一栏一页；跳章 / 改字号行距 / 窗口尺寸变化后按章内比例重新定位，并上报阅读位置 */
function usePagingLayout(
  props: Pick<ReaderViewProps, 'novelId' | 'start' | 'settings' | 'onLocation'>,
  frame: React.RefObject<HTMLDivElement | null>,
  columns: React.RefObject<HTMLDivElement | null>
) {
  const { novelId, start, settings, onLocation } = props;
  const [paging, setPaging] = useState<Paging>({ chapter: start.chapter, page: 0, pages: 1 });
  const target = useRef({ ratio: start.position, toEnd: false });
  const ratioNow = useRef(start.position);
  const chapter = useNovelChapterQuery(novelId, paging.chapter);
  const data = chapter.data?.chapter_no === paging.chapter ? chapter.data : undefined;

  // 只在真正跳章时重置（首次挂载已按 start 初始化）；resetTick 保证跳到同一章也会重新测量
  const seenSeq = useRef(start.seq);
  const [resetTick, setResetTick] = useState(0);
  useEffect(() => {
    if (start.seq === seenSeq.current) return;
    seenSeq.current = start.seq;
    target.current = { ratio: start.position, toEnd: false };
    setPaging({ chapter: start.chapter, page: 0, pages: 1 });
    setResetTick((t) => t + 1);
  }, [start]);

  const measure = useCallback(() => {
    const el = columns.current;
    if (!el) return;
    const w = Math.max(1, (frame.current?.clientWidth ?? 1) - 44);
    el.style.columnWidth = `${w}px`;
    const pages = Math.max(1, Math.round((el.scrollWidth + GAP) / (w + GAP)));
    const { ratio, toEnd } = target.current;
    const page = toEnd ? pages - 1 : Math.min(pages - 1, Math.round(ratio * (pages - 1)));
    setPaging((p) => ({ ...p, page, pages }));
  }, [columns, frame]);

  // 先记下当前章内比例（改字号行距时沿用），再测量
  useLayoutEffect(() => {
    target.current = { ratio: ratioNow.current, toEnd: false };
  }, [settings.fontSize, settings.lineHeight]);
  // 解锁后试读版换成全章：停在试读读到的同一处（试读比例 × 试读占全章的比例），而不是跳回章首
  const lastTrial = useRef(data?.trial ?? null);
  useLayoutEffect(() => {
    const before = lastTrial.current;
    lastTrial.current = data?.trial ?? null;
    if (data && before && !data.trial && before.chapter_chars > 0)
      target.current = {
        ratio: ratioNow.current * (before.chars / before.chapter_chars),
        toEnd: false,
      };
  }, [data]);
  useLayoutEffect(() => {
    if (data) measure();
  }, [data, measure, resetTick, settings.fontSize, settings.lineHeight]);
  useEffect(() => {
    const el = frame.current;
    if (!el) return;
    const observer = new ResizeObserver(() => {
      target.current = { ratio: ratioNow.current, toEnd: false };
      measure();
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [frame, measure]);
  useEffect(() => {
    ratioNow.current = ratioOf(paging);
    if (data) onLocation(paging.chapter, ratioOf(paging));
  }, [data, onLocation, paging]);

  const goChapter = (no: number, toEnd: boolean) => {
    target.current = { ratio: 0, toEnd };
    setPaging({ chapter: no, page: 0, pages: 1 });
  };
  return { paging, setPaging, goChapter, chapter, data };
}

/** 左右翻页：CSS 多栏一栏一页；改字号 / 行距 / 窗口尺寸后按章内比例重新定位；章尾直接进下一章 */
export function ReaderPageView(props: ReaderViewProps) {
  const { chapterCount, settings, onReading, onTapCenter, onNotice, paywall } = props;
  const frame = useRef<HTMLDivElement>(null);
  const columns = useRef<HTMLDivElement>(null);
  const { paging, setPaging, goChapter, chapter, data } = usePagingLayout(props, frame, columns);
  const width = () => Math.max(1, (frame.current?.clientWidth ?? 1) - 44);

  const next = () => {
    if (paging.page < paging.pages - 1) setPaging({ ...paging, page: paging.page + 1 });
    else if (paging.chapter < chapterCount) goChapter(paging.chapter + 1, false);
    // 只能试读时：读完最后一页再往后翻才弹解锁（一翻到最后一页就弹会挡住这页还没读的字）
    else if (paywall) paywall.open();
    else onNotice('全书完');
  };
  const prev = () => {
    if (paging.page > 0) setPaging({ ...paging, page: paging.page - 1 });
    else if (paging.chapter > 1) goChapter(paging.chapter - 1, true);
    else onNotice('已经是第一页');
  };
  const { dragX, handlers } = usePageGestures(width, { next, prev, onReading, onTapCenter });

  return (
    <>
      <div
        ref={frame}
        {...handlers}
        className="absolute inset-x-0 bottom-16 top-14 touch-none overflow-hidden px-[22px]"
      >
        {data ? (
          <div
            ref={columns}
            className={`h-full text-justify ${READER_TEXT_CLASS} motion-safe:transition-transform motion-safe:duration-300`}
            style={{
              columnGap: GAP,
              fontSize: settings.fontSize,
              lineHeight: settings.lineHeight,
              transform: `translateX(${-paging.page * (width() + GAP) + dragX}px)`,
              transitionDuration: dragX ? '0ms' : undefined,
            }}
          >
            <h2 className="mb-5 mt-2 text-[1.15em] font-bold tracking-wide">
              第 {paging.chapter} 章
            </h2>
            {data.paragraphs.map((text, i) => (
              <p
                key={i}
                className={`mb-[0.9em] indent-[2em] ${data.trial && i === data.paragraphs.length - 1 ? 'opacity-50' : ''}`}
              >
                {text}
              </p>
            ))}
            {data.trial && paywall ? (
              <div className="break-inside-avoid" onPointerUp={(event) => event.stopPropagation()}>
                <TrialEnd onOpen={paywall.open} />
              </div>
            ) : null}
          </div>
        ) : isNovelLockedError(chapter.error) && paywall ? (
          <div className="flex h-full items-center justify-center">
            <div onPointerUp={(event) => event.stopPropagation()}>
              <TrialEnd onOpen={paywall.open} />
            </div>
          </div>
        ) : (
          <div className="flex h-full items-center justify-center text-sm opacity-60" role="status">
            {chapter.isError ? (
              <button
                type="button"
                onPointerUp={(event) => event.stopPropagation()}
                onClick={() => void chapter.refetch()}
                className="min-h-11 rounded-xl border border-current/30 px-5"
              >
                这一章没能加载，点此重试
              </button>
            ) : (
              '正在加载…'
            )}
          </div>
        )}
      </div>
      <div className="pointer-events-none absolute inset-x-[22px] bottom-6 flex justify-between text-[11px] opacity-50">
        <span>第 {paging.chapter} 章</span>
        <span>
          {paging.page + 1} / {paging.pages}
        </span>
      </div>
    </>
  );
}
