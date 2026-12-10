'use client';

import { useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { Check, ChevronLeft, ChevronRight, Loader2 } from 'lucide-react';
import type { BioLinkState, BioLinkStatusData } from '@miniapp/shared';

import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet';
import { getTelegramPlatform } from '@/lib/perf/env-tags';
import { openTelegramCommunity, useTelegramBackButton } from '@/lib/telegram/hooks';
import { cn } from '@/lib/utils';

/** 下滑超过这个距离松手就收起 */
const SWIPE_CLOSE_PX = 80;

function tutorialFor(status: BioLinkStatusData): string[] {
  const platform = getTelegramPlatform();
  if (platform === 'ios') return status.tutorial.ios;
  if (platform === 'android' || platform === 'android_x') return status.tutorial.android;
  return [];
}

/** 预览里把链接标蓝：提醒「文字可以改，链接别动」 */
function Preview({ text, link }: { text: string; link: string }) {
  const at = link ? text.indexOf(link) : -1;
  return (
    <p className="select-text break-all rounded-[14px] border border-border bg-background px-3.5 py-3 text-[13.5px] leading-[1.65] text-foreground/90">
      {at < 0 ? (
        text
      ) : (
        <>
          {text.slice(0, at)}
          <span className="text-[#5b8def] dark:text-[#8ab4ff]">{link}</span>
          {text.slice(at + link.length)}
        </>
      )}
    </p>
  );
}

function TutorialZoom({
  images,
  index,
  onIndex,
  onClose,
}: {
  images: string[];
  index: number;
  onIndex: (index: number) => void;
  onClose: () => void;
}) {
  const step = (delta: number) => (event: { stopPropagation: () => void }) => {
    event.stopPropagation();
    onIndex(index + delta);
  };
  return (
    <div
      role="presentation"
      onClick={onClose}
      className="fixed inset-0 z-[70] flex cursor-zoom-out flex-col items-center justify-center gap-3.5 bg-black/85"
    >
      {index > 0 ? (
        <button
          type="button"
          aria-label="上一张"
          onClick={step(-1)}
          className="absolute left-2.5 top-1/2 grid size-11 -translate-y-1/2 place-items-center rounded-full bg-white/[0.12] text-white"
        >
          <ChevronLeft className="size-6" aria-hidden />
        </button>
      ) : null}
      {/* eslint-disable-next-line @next/next/no-img-element -- 运营上传的教程截图，原样显示 */}
      <img
        src={images[index]}
        alt={`第 ${index + 1} 步`}
        className="max-h-[78vh] max-w-[84vw] rounded-[18px] border border-white/15 object-contain"
      />
      <div className="flex gap-2">
        {images.map((url, dot) => (
          <span
            key={`${url}-${dot}`}
            className={cn('size-1.5 rounded-full', dot === index ? 'bg-white' : 'bg-[#555]')}
          />
        ))}
      </div>
      {index < images.length - 1 ? (
        <button
          type="button"
          aria-label="下一张"
          onClick={step(1)}
          className="absolute right-2.5 top-1/2 grid size-11 -translate-y-1/2 place-items-center rounded-full bg-white/[0.12] text-white"
        >
          <ChevronRight className="size-6" aria-hidden />
        </button>
      ) : null}
    </div>
  );
}

function CheckOutcome({
  outcome,
  botUsername,
}: {
  outcome: BioLinkState | null;
  botUsername: string;
}) {
  if (outcome === 'unreadable') {
    return (
      <div className="mt-3.5 rounded-[14px] border border-[#e2b08a]/25 bg-[#e2b08a]/[0.08] px-3.5 py-3 text-[13px] leading-relaxed text-[#b0703f] dark:text-[#ecc7a8]">
        看不到你的简介：点一下秘境机器人再回来就行
        <div className="mt-2.5">
          <button
            type="button"
            onClick={() => openTelegramCommunity(`https://t.me/${botUsername}`)}
            className="min-h-9 rounded-full bg-[#e2b08a]/[0.16] px-3.5 text-[12.5px] text-[#8a5530] dark:text-[#f3d6bf]"
          >
            打开 @{botUsername}
          </button>
        </div>
      </div>
    );
  }
  const text =
    outcome === 'missing' || outcome === 'removed'
      ? '还没看到链接，粘贴后记得点「完成」保存'
      : outcome === 'unknown'
        ? '这次没检测成，稍后再点一下'
        : null;
  if (!text) return null;
  return (
    <div
      role="status"
      className="mt-3.5 rounded-[14px] border border-[#e2b08a]/25 bg-[#e2b08a]/[0.08] px-3.5 py-3 text-[13px] leading-relaxed text-[#b0703f] dark:text-[#ecc7a8]"
    >
      {text}
    </div>
  );
}

/**
 * 复制后的抽屉（交互稿 12-10）：已复制 → 预览 → 两步（附截图教程）→ 检测一下。
 * 下滑或返回键收起；回到前台的自动检测由宿主负责，这里只展示结果。
 */
export function BioLinkSheet({
  open,
  status,
  checking,
  outcome,
  onCheck,
  onClose,
}: {
  open: boolean;
  status: BioLinkStatusData;
  checking: boolean;
  /** 本次打开抽屉后最近一次检测的结果；没检测过为 null */
  outcome: BioLinkState | null;
  onCheck: () => void;
  onClose: () => void;
}) {
  const [zoomAt, setZoomAt] = useState<number | null>(null);
  const images = tutorialFor(status);
  useTelegramBackButton(
    open ? () => (zoomAt !== null ? setZoomAt(null) : onClose()) : null,
    'dialog'
  );

  const swipe = useSwipeDownToClose(onClose);

  return (
    <Sheet open={open} onOpenChange={(next) => (next ? undefined : onClose())}>
      <SheetContent
        ref={swipe.ref}
        side="bottom"
        data-bio-link-sheet
        onOpenAutoFocus={(event) => event.preventDefault()}
        {...swipe.handlers}
        className="mx-auto max-w-screen-sm touch-pan-x rounded-t-[26px] border-border bg-card px-5 pb-[calc(env(safe-area-inset-bottom)+1.5rem)] pt-2.5"
      >
        <div className="mx-auto mb-4 h-1 w-9 rounded-full bg-border" aria-hidden />
        <SheetTitle className="mb-3.5 flex items-center gap-2 text-[17px] font-bold">
          <span className="grid size-[22px] place-items-center rounded-full bg-mauve/15 text-mauve dark:bg-[#d7b4bf]/[0.18] dark:text-[#ecd2dc]">
            <Check className="size-[13px]" strokeWidth={3} aria-hidden />
          </span>
          已复制
        </SheetTitle>
        <Preview text={status.bio_text} link={status.link} />
        <SheetDescription className="mx-0.5 mt-1.5 text-[11.5px] text-muted-foreground">
          文字可以改，链接别动
        </SheetDescription>

        <BioLinkSteps images={images} onZoom={setZoomAt} />

        <CheckOutcome outcome={checking ? null : outcome} botUsername={status.bot_username} />

        <div className="mt-4 flex items-center justify-between">
          <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
            {checking ? (
              <>
                <Loader2 className="size-3 animate-spin" aria-hidden />
                检测中
              </>
            ) : (
              <>
                <span
                  className="size-1.5 animate-pulse rounded-full bg-mauve dark:bg-[#d7b4bf]"
                  aria-hidden
                />
                等你挂上
              </>
            )}
          </span>
          <button
            type="button"
            disabled={checking}
            onClick={onCheck}
            className="min-h-11 px-1 text-[13px] text-mauve disabled:opacity-60 dark:text-[#ecd2dc]"
          >
            检测一下
          </button>
        </div>

        {zoomAt !== null && images.length > 0 ? (
          <TutorialZoom
            images={images}
            index={Math.min(Math.max(zoomAt, 0), images.length - 1)}
            onIndex={setZoomAt}
            onClose={() => setZoomAt(null)}
          />
        ) : null}
      </SheetContent>
    </Sheet>
  );
}

function StepNumber({ n }: { n: number }) {
  return (
    <span className="grid size-[22px] shrink-0 place-items-center rounded-full bg-mauve/[0.14] text-xs font-bold text-mauve dark:bg-[#d7b4bf]/[0.14] dark:text-[#ecd2dc]">
      {n}
    </span>
  );
}

/** 两步：去 TG 粘贴（附截图教程缩略图，点开放大）→ 回来到账 */
function BioLinkSteps({ images, onZoom }: { images: string[]; onZoom: (index: number) => void }) {
  return (
    <ol className="mb-1 mt-3.5 grid gap-2.5 text-sm">
      <li className="flex items-center gap-2.5">
        <StepNumber n={1} />
        <span>
          去 TG <b className="font-semibold text-foreground">设置 → 简介</b>，粘贴保存
        </span>
      </li>
      {images.length > 0 ? (
        <li className="ml-8 flex gap-2">
          {images.map((url, index) => (
            <button
              key={`${url}-${index}`}
              type="button"
              aria-label={`放大第 ${index + 1} 步`}
              onClick={() => onZoom(index)}
              className="min-w-0 flex-1 cursor-zoom-in"
            >
              {/* eslint-disable-next-line @next/next/no-img-element -- 运营上传的教程截图 */}
              <img
                src={url}
                alt=""
                loading="lazy"
                className="aspect-[200/356] w-full rounded-[10px] border border-white/10 bg-black object-cover"
              />
            </button>
          ))}
        </li>
      ) : null}
      <li className="flex items-center gap-2.5">
        <StepNumber n={2} />
        <span>
          回到这里马上到账，<b className="font-semibold text-foreground">以后每天自动补</b>
        </span>
      </li>
    </ol>
  );
}

/**
 * 抽屉下滑收起：手指移动直接改 transform（不走重渲染），松手超过阈值顺势滑出再关闭，否则回弹。
 * 按钮、图片、预览文字上按下不算拖动（要能点、能长按复制）。
 */
function useSwipeDownToClose(onClose: () => void) {
  const drag = useRef<{ id: number; y: number; dy: number } | null>(null);
  const ref = useRef<HTMLDivElement | null>(null);
  const paint = (dy: number, animate: boolean) => {
    if (!ref.current) return;
    ref.current.style.transition = animate ? 'transform 200ms ease-out' : 'none';
    ref.current.style.transform = dy ? `translateY(${dy}px)` : '';
  };
  const end = () => {
    const g = drag.current;
    drag.current = null;
    if (!g) return;
    if (g.dy <= SWIPE_CLOSE_PX) {
      paint(0, true);
      return;
    }
    paint(window.innerHeight, true);
    window.setTimeout(() => {
      onClose();
      paint(0, false);
    }, 200);
  };
  const handlers = {
    onPointerDown: (event: ReactPointerEvent<HTMLDivElement>) => {
      if ((event.target as HTMLElement).closest('button, img, p.select-text')) return;
      drag.current = { id: event.pointerId, y: event.clientY, dy: 0 };
    },
    onPointerMove: (event: ReactPointerEvent<HTMLDivElement>) => {
      const g = drag.current;
      if (!g || g.id !== event.pointerId) return;
      g.dy = Math.max(0, event.clientY - g.y);
      paint(g.dy, false);
    },
    onPointerUp: end,
    onPointerCancel: end,
  };
  return { ref, handlers };
}
