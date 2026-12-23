'use client';

import { useEffect, useRef, type RefObject } from 'react';
import { Loader2 } from 'lucide-react';
import type { ChatReplyImage } from '@miniapp/shared';
import { cn } from '@/lib/utils';
import { useImagePager } from './use-image-pager';

/** 大图本身。前后各挂一张，滑动时看得到旁边那张。 */
export function ImageStage({
  images,
  current,
  onPick,
  onClose,
  onLoadError,
  panelRef,
  backdropRef,
}: {
  images: ChatReplyImage[];
  current: ChatReplyImage;
  onPick: (id: string) => void;
  onClose: () => void;
  onLoadError: (url: string) => void;
  panelRef: RefObject<HTMLElement | null>;
  backdropRef: RefObject<HTMLElement | null>;
}) {
  const at = Math.max(
    0,
    images.findIndex((item) => item.id === current.id)
  );
  const { trackRef, handlers } = useImagePager({
    currentId: current.id,
    previousId: images[at - 1]?.id,
    nextId: images[at + 1]?.id,
    onTurn: onPick,
    onClose,
    panelRef,
    backdropRef,
  });
  return (
    <div
      {...handlers}
      className="relative min-h-0 flex-1 touch-none select-none overflow-hidden"
      onClick={() => {
        if (document.activeElement instanceof HTMLInputElement) document.activeElement.blur();
      }}
    >
      <div ref={trackRef} className="absolute inset-0">
        {[-1, 0, 1].map((offset) => {
          const item = images[at + offset];
          if (!item) return null;
          return (
            <div
              key={item.id}
              aria-hidden={offset !== 0}
              style={{ transform: `translateX(${offset * 100}%)` }}
              className="absolute inset-0 flex items-center justify-center px-3"
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={item.url}
                alt={offset === 0 ? '这一幕的画面' : ''}
                draggable={false}
                onError={() => onLoadError(item.url)}
                className="sentry-block max-h-full max-w-full rounded-[14px] object-contain"
              />
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** 大图下面的一排小图，先画的在左边；正在画的那张在最后转圈。 */
export function ImageVersionStrip({
  images,
  missing,
  currentId,
  unseenId,
  drawing,
  onPick,
}: {
  images: ChatReplyImage[];
  missing: number;
  currentId: string;
  unseenId: string | null;
  drawing: boolean;
  onPick: (id: string) => void;
}) {
  const stripRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const strip = stripRef.current;
    const target = strip?.querySelector<HTMLElement>('[aria-current="true"]');
    if (!strip || !target) return;
    // 刚开始画时露出最后的转圈，其余时候把正在看的那张放到中间
    const left = drawing
      ? strip.scrollWidth
      : target.offsetLeft - (strip.clientWidth - target.offsetWidth) / 2;
    strip.scrollTo({ left, behavior: 'smooth' });
  }, [currentId, images.length, drawing]);
  const box = 'h-[60px] w-[45px] shrink-0 rounded-lg';
  return (
    <div
      ref={stripRef}
      role="group"
      aria-label="画过的图"
      className="relative mx-auto flex max-w-full shrink-0 touch-pan-x gap-2 overflow-x-auto px-3 pt-3 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
    >
      {Array.from({ length: missing }, (_, index) => (
        <span key={index} aria-hidden className={cn(box, 'bg-white/10')} />
      ))}
      {images.map((item, index) => {
        const active = item.id === currentId;
        return (
          <button
            key={item.id}
            type="button"
            aria-label={`第 ${missing + index + 1} 张`}
            aria-current={active}
            onClick={() => onPick(item.id)}
            className={cn(
              box,
              'relative mb-0.5 mt-0.5 bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
              active && 'ring-2 ring-white'
            )}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={item.url}
              alt=""
              draggable={false}
              decoding="async"
              className={cn(
                'sentry-block size-full rounded-lg object-cover transition-opacity',
                active ? '' : 'opacity-60'
              )}
            />
            {item.id === unseenId ? (
              <span
                title="刚画好"
                className="absolute -right-0.5 -top-0.5 size-2.5 rounded-full bg-destructive"
              />
            ) : null}
          </button>
        );
      })}
      {drawing ? (
        <span
          role="status"
          className={cn(box, 'mt-0.5 grid place-items-center bg-white/10 text-white/70')}
        >
          <Loader2 className="size-4 animate-spin" aria-hidden />
          <span className="sr-only">正在画</span>
        </span>
      ) : null}
    </div>
  );
}
