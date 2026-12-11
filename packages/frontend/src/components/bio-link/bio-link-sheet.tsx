'use client';

import { useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { Check, ChevronLeft, ChevronRight, Loader2 } from 'lucide-react';
import type { BioLinkState, BioLinkStatusData } from '@miniapp/shared';

import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet';
import { getTelegramPlatform } from '@/lib/perf/env-tags';
import { openTelegramCommunity, useTelegramBackButton } from '@/lib/telegram/hooks';
import { cn } from '@/lib/utils';

import { BioTextPreview } from './bio-link-preview';
import { BioLinkVaultPanel } from './bio-link-vault-panel';

/** 下滑超过这个距离松手就收起 */
const SWIPE_CLOSE_PX = 80;

function tutorialFor(status: BioLinkStatusData): string[] {
  const platform = getTelegramPlatform();
  if (platform === 'ios') return status.tutorial.ios;
  if (platform === 'android' || platform === 'android_x') return status.tutorial.android;
  return [];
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
      <div className="mt-3 rounded-[14px] border border-[#e2b08a]/25 bg-[#e2b08a]/[0.08] px-3.5 py-2.5 text-[12.5px] leading-relaxed text-[#b0703f] dark:text-[#ecc7a8]">
        看不到你的简介：点一下秘境机器人再回来就行
        <div className="mt-2">
          <button
            type="button"
            onClick={() => openTelegramCommunity(`https://t.me/${botUsername}`)}
            className="min-h-9 rounded-full bg-[#e2b08a]/[0.16] px-3.5 text-xs text-[#8a5530] dark:text-[#f3d6bf]"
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
      className="mt-3 rounded-[14px] border border-[#e2b08a]/25 bg-[#e2b08a]/[0.08] px-3.5 py-2.5 text-[12.5px] leading-relaxed text-[#b0703f] dark:text-[#ecc7a8]"
    >
      {text}
    </div>
  );
}

function RulesBox({ status }: { status: BioLinkStatusData }) {
  return (
    <div className="mb-3 grid gap-1.5 rounded-[14px] border border-border bg-secondary/40 px-3 py-2.5 text-xs leading-relaxed text-muted-foreground dark:border-white/[0.07] dark:bg-white/[0.035] dark:text-[#c9bfc7]">
      <div className="flex items-start gap-2">
        <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-[#d9b48a]" aria-hidden />
        <span>
          挂着每天{' '}
          <b className="font-semibold text-amber-700 dark:text-[#f0d7ac]">
            +{status.daily_credits} 星尘
          </b>
          ，最多攒{' '}
          <b className="font-semibold text-amber-700 dark:text-[#f0d7ac]">{status.cap_credits}</b>（
          {status.cap_days} 天）；满 {status.cap_credits} 不再涨，点领取清空后继续涨
        </span>
      </div>
      {status.invite_free_chat_days > 0 ? (
        <div className="flex items-start gap-2">
          <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-[#d9b48a]" aria-hidden />
          <span>
            每个通过你链接加入的新人{' '}
            <b className="font-semibold text-amber-700 dark:text-[#f0d7ac]">
              +{status.invite_free_chat_days} 天畅聊
            </b>
            ，首次充值再 <b className="font-semibold text-amber-700 dark:text-[#f0d7ac]">+3 天</b>
          </span>
        </div>
      ) : null}
    </div>
  );
}

function UnlinkedSheetBody({
  status,
  copiedJustNow,
  checking,
  outcome,
  images,
  onCopy,
  onCheck,
  onZoom,
}: {
  status: BioLinkStatusData;
  copiedJustNow: boolean;
  checking: boolean;
  outcome: BioLinkState | null;
  images: string[];
  onCopy: () => void;
  onCheck: () => void;
  onZoom: (index: number) => void;
}) {
  return (
    <>
      <SheetTitle className="mb-3 flex items-center gap-2 text-[17px] font-bold">
        {copiedJustNow ? (
          <>
            <span className="grid size-[22px] place-items-center rounded-full bg-mauve/15 text-mauve dark:bg-[#d7b4bf]/[0.18] dark:text-[#ecd2dc]">
              <Check className="size-[13px]" strokeWidth={3} aria-hidden />
            </span>
            已复制，去 TG 粘贴
          </>
        ) : (
          '挂简介领星尘'
        )}
      </SheetTitle>
      <SheetDescription className="sr-only">
        复制专属简介链接到 Telegram 简介并检测领取星尘
      </SheetDescription>

      {status.state === 'removed' ? (
        <div className="mb-3 rounded-[14px] border border-[#e2b08a]/25 bg-[#e2b08a]/[0.08] px-3.5 py-2.5 text-[12.5px] leading-relaxed text-[#b0703f] dark:text-[#ecc7a8]">
          {status.pending_credits > 0 ? (
            <>
              已攒 <b className="font-semibold">{status.pending_credits} 星尘</b>
              暂停中，挂回链接即可一次领走并继续涨。
            </>
          ) : (
            '简介里的链接不见了，重新粘贴保存即可继续领。'
          )}
        </div>
      ) : null}

      <RulesBox status={status} />

      <BioTextPreview text={status.bio_text} link={status.link} />
      <div className="mt-1.5 flex items-center justify-between px-0.5">
        <span className="text-[11.5px] text-muted-foreground">文字可以改，链接别动</span>
        <button
          type="button"
          onClick={onCopy}
          className="min-h-8 rounded-full bg-mauve/15 px-3 text-xs font-semibold text-mauve dark:bg-[#d7b4bf]/15 dark:text-[#ecd2dc]"
        >
          {copiedJustNow ? '已复制' : '一键复制'}
        </button>
      </div>

      <BioLinkSteps images={images} onZoom={onZoom} />

      <CheckOutcome outcome={checking ? null : outcome} botUsername={status.bot_username} />

      <div className="mt-3.5 flex items-center justify-between">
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
    </>
  );
}

/**
 * 详情 / 复制 / 领取 统一抽屉（v2）：
 * - 已挂上：星尘池进度 + 一键领取清空 + 拉新战绩 + 轻量复制文案；
 * - 未挂 / 断链：规则说明 + 断链待领提醒 + 文案复制 + 分系统截图教程 + 检测一下。
 * 下滑或返回键收起；回到前台的自动检测由宿主负责。
 */
export function BioLinkSheet({
  open,
  status,
  copiedJustNow,
  checking,
  claiming,
  claimFailed,
  outcome,
  onCopy,
  onCheck,
  onClaim,
  onClose,
}: {
  open: boolean;
  status: BioLinkStatusData;
  copiedJustNow: boolean;
  checking: boolean;
  claiming: boolean;
  claimFailed: boolean;
  /** 本次打开抽屉后最近一次检测的结果；没检测过为 null */
  outcome: BioLinkState | null;
  onCopy: () => void;
  onCheck: () => void;
  onClaim: () => void;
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
        className="mx-auto max-h-[90dvh] max-w-screen-sm overflow-y-auto touch-pan-y rounded-t-[26px] border-border bg-card px-5 pb-[calc(env(safe-area-inset-bottom)+1.5rem)] pt-2.5"
      >
        <div className="mx-auto mb-3.5 h-1 w-9 rounded-full bg-border" aria-hidden />

        {status.state === 'linked' ? (
          <BioLinkVaultPanel
            status={status}
            claiming={claiming}
            claimFailed={claimFailed}
            onClaim={onClaim}
            onCopy={onCopy}
          />
        ) : (
          <UnlinkedSheetBody
            status={status}
            copiedJustNow={copiedJustNow}
            checking={checking}
            outcome={outcome}
            images={images}
            onCopy={onCopy}
            onCheck={onCheck}
            onZoom={setZoomAt}
          />
        )}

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

/** 两步：去 TG 粘贴（附截图教程缩略图，点开放大）→ 回来检测挂上、记得回来领 */
function BioLinkSteps({ images, onZoom }: { images: string[]; onZoom: (index: number) => void }) {
  return (
    <ol className="mb-1 mt-3 grid gap-2.5 text-[13.5px]">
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
          回到这里检测挂上，<b className="font-semibold text-foreground">记得回来点领取</b>
        </span>
      </li>
    </ol>
  );
}

/**
 * 抽屉下滑收起：手指移动直接改 transform（不走重渲染），松手超过阈值顺势滑出再关闭，否则回弹。
 * 按钮、图片、预览文字上按下或内容已下滚时不算拖动（要能滚动、能点、能长按复制）。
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
      if (ref.current && ref.current.scrollTop > 0) return;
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
