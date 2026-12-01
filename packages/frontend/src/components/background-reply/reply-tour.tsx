'use client';

import { usePathname, useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ReplyTourEvent } from '@miniapp/shared';

import { recordReplyTourEvent } from '@/lib/api/growth-prompts';
import { TourAborted } from '@/lib/background-reply/tour-dom';
import { useTelegramBackButton } from '@/lib/telegram';
import { useBackgroundReplyStore, type ReplyTourStep } from '@/stores/background-reply-store';
import {
  contractStep,
  EMPTY_VIEW,
  TOUR_SCRIPTS,
  type TourAction,
  type TourBubble,
  type TourContext,
  type TourView,
} from './reply-tour-steps';

/** 离开对话之后的步骤：此时这条回复必须还在跟踪里，否则用户已经自己回去了 */
const AFTER_LEAVE: ReadonlySet<ReplyTourStep> = new Set([
  'pill',
  'novels',
  'book',
  'read',
  'handoff',
  'waiting',
  'green',
]);

function endTour(event: ReplyTourEvent, step: ReplyTourStep) {
  void recordReplyTourEvent(event, contractStep(step));
  useBackgroundReplyStore.getState().setTour(null);
}

function setStep(step: ReplyTourStep) {
  const { tour, setTour } = useBackgroundReplyStore.getState();
  if (tour) setTour({ ...tour, step });
}

/** 每一步跑自己的脚本；换步骤或结束时中止上一步正在等的东西 */
function useTourEngine(step: ReplyTourStep | null): TourView {
  const router = useRouter();
  const [view, setView] = useState<TourView>(EMPTY_VIEW);
  const navigate = useRef(router.push);
  navigate.current = router.push;

  useEffect(() => {
    if (!step) {
      setView(EMPTY_VIEW);
      return;
    }
    const controller = new AbortController();
    const ctx: TourContext = {
      signal: controller.signal,
      show: (partial) => {
        if (!controller.signal.aborted) setView((current) => ({ ...current, ...partial }));
      },
      next: (nextStep) => {
        if (!controller.signal.aborted) setStep(nextStep);
      },
      end: (event, at) => {
        if (!controller.signal.aborted) endTour(event, at);
      },
      navigate: (href) => navigate.current(href),
      isReady: () => useBackgroundReplyStore.getState().replies.some((r) => r.readyAt !== null),
    };
    TOUR_SCRIPTS[step](ctx).catch((error: unknown) => {
      if (!(error instanceof TourAborted)) endTour('aborted', step);
    });
    return () => controller.abort();
  }, [step]);

  return view;
}

function Bubble({ bubble, onAction }: { bubble: TourBubble; onAction: (a: TourAction) => void }) {
  const style: React.CSSProperties =
    bubble.place === 'anchor' && bubble.anchor
      ? { top: bubble.anchor.bottom + 12, left: 12 }
      : bubble.place === 'center'
        ? { top: '40%', left: '50%', transform: 'translateX(-50%)' }
        : {
            top: 'calc(env(safe-area-inset-top, 0px) + 72px)',
            left: '50%',
            transform: 'translateX(-50%)',
          };
  return (
    <div
      role="dialog"
      aria-label={bubble.title}
      data-reply-tour-bubble
      className="fixed z-[97] w-[min(300px,calc(100vw-24px))] rounded-2xl border border-border bg-popover px-4 py-3 text-popover-foreground shadow-2xl motion-safe:animate-in motion-safe:fade-in-0"
      style={style}
    >
      {bubble.place === 'anchor' && bubble.anchor ? (
        <span
          aria-hidden
          className="absolute -top-[6px] h-3 w-3 rotate-45 border-l border-t border-border bg-popover"
          style={{ left: Math.max(10, bubble.anchor.centerX - 12 - 6) }}
        />
      ) : null}
      <p className="text-[15px] font-semibold leading-snug">{bubble.title}</p>
      {bubble.text ? (
        <p className="mt-1 text-[13px] leading-relaxed text-muted-foreground">{bubble.text}</p>
      ) : null}
      <div className="mt-3 flex items-center justify-between">
        <button
          type="button"
          onClick={() => onAction(bubble.secondary.action)}
          className="min-h-9 px-1 text-[13px] text-muted-foreground"
        >
          {bubble.secondary.label}
        </button>
        {bubble.primary ? (
          <button
            type="button"
            onClick={() => onAction(bubble.primary!.action)}
            className="min-h-9 rounded-full bg-primary px-4 text-[13px] font-semibold text-primary-foreground"
          >
            {bubble.primary.label}
          </button>
        ) : null}
      </div>
    </div>
  );
}

/**
 * 后台回复一次性引导：替用户把「退出对话 → 小说 → 开始阅读」真走一遍，变绿时教他点回来。
 * 每一步都能跳过；Telegram 返回键先关引导。等不到页面元素就安静结束，胶囊照常可用。
 */
export function ReplyTour() {
  const tour = useBackgroundReplyStore((state) => state.tour);
  const replies = useBackgroundReplyStore((state) => state.replies);
  const pathname = usePathname();
  const step = tour?.step ?? null;
  const view = useTourEngine(step);
  const anyReady = replies.some((reply) => reply.readyAt !== null);
  const tracked = Boolean(tour && replies.some((reply) => reply.sessionId === tour.sessionId));

  useEffect(() => {
    if (!step) return;
    if (step === 'propose' && pathname && !pathname.startsWith('/chat/')) {
      // 没点气泡、自己按返回出去了：等于选了出去逛逛，从圈出胶囊那步接着教
      void recordReplyTourEvent('accepted', 'propose');
      setStep('pill');
    } else if (AFTER_LEAVE.has(step) && !tracked) {
      // 用户自己回到了对话（或会话被删）：引导没必要再走
      endTour('skipped', step);
    } else if ((step === 'handoff' || step === 'waiting') && anyReady) {
      setStep('green');
    }
  }, [anyReady, pathname, step, tracked]);

  const onAction = useCallback(
    (action: TourAction) => {
      if (!step) return;
      if (action === 'leave') {
        void recordReplyTourEvent('accepted', 'propose');
        setStep('leave');
      } else if (action === 'decline') endTour('declined', 'propose');
      else if (action === 'ok') setStep('waiting');
      else endTour('skipped', step);
    },
    [step]
  );

  const visible = Boolean(step && step !== 'waiting');
  useTelegramBackButton(
    visible ? () => onAction(step === 'propose' ? 'decline' : 'skip') : null,
    'dialog'
  );

  if (!step) return null;
  return (
    <>
      {view.blocking ? (
        <div aria-hidden className="fixed inset-0 z-[90]" onClick={(e) => e.stopPropagation()} />
      ) : null}
      {view.spot ? (
        <div
          aria-hidden
          className="pointer-events-none fixed z-[91] rounded-full ring-[1.5px] ring-[#d9b07f]/60"
          style={{ ...view.spot, boxShadow: '0 0 0 9999px rgb(8 6 8 / 0.66)' }}
        />
      ) : null}
      {view.ring ? (
        <span
          aria-hidden
          className="reply-tour-ring"
          data-mode={view.ring.mode}
          style={{ left: view.ring.x, top: view.ring.y }}
        />
      ) : null}
      {view.bubble ? <Bubble bubble={view.bubble} onAction={onAction} /> : null}
    </>
  );
}
