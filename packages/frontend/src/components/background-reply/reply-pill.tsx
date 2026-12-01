'use client';

import { usePathname, useRouter } from 'next/navigation';

import { recordReplyTourEvent } from '@/lib/api/growth-prompts';
import { pickReturnReply, useBackgroundReplyStore } from '@/stores/background-reply-store';
import { pillBottom, pillPlacement } from './placement';
import { contractStep } from './reply-tour-steps';

/**
 * 后台回复胶囊：生成中跳竖条，出结果（不分完成 / 中断）变绿点 + ›。点它回到那个会话。
 * z-index 低于对话框与底部面板：面板打开时遮罩自然盖住它，不抢「开始阅读」这类按钮。
 */
export function ReplyPill() {
  const pathname = usePathname();
  const router = useRouter();
  const replies = useBackgroundReplyStore((state) => state.replies);
  const tourStep = useBackgroundReplyStore((state) => state.tour?.step ?? null);
  const placement = pillPlacement(pathname);
  if (!placement || replies.length === 0) return null;

  const ready = replies.some((reply) => reply.readyAt !== null);
  const open = () => {
    const state = useBackgroundReplyStore.getState();
    const target = pickReturnReply(state.replies);
    if (!target) return;
    if (state.tour) {
      const step = state.tour.step;
      void recordReplyTourEvent(step === 'green' ? 'completed' : 'skipped', contractStep(step));
      state.setTour(null);
    }
    state.clear(target.sessionId);
    router.push(target.returnHref);
  };

  return (
    <button
      type="button"
      data-reply-pill
      data-ready={ready}
      data-tour={tourStep === 'pill' || tourStep === 'green'}
      aria-label={ready ? '回复好了，回到对话' : '回复还在写，回到对话'}
      className="reply-pill"
      style={{ bottom: pillBottom(placement) }}
      onClick={open}
    >
      {ready ? (
        <>
          <span className="reply-pill-dot" aria-hidden />
          <span className="reply-pill-go" aria-hidden />
        </>
      ) : (
        <span className="reply-pill-eq" aria-hidden>
          <i />
          <i />
          <i />
          <i />
          <i />
        </span>
      )}
    </button>
  );
}
