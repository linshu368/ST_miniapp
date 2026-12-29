'use client';

import { useRef } from 'react';
import { ImagePlus, Loader2, X } from 'lucide-react';
import { trackInstantInteraction } from '@/lib/perf/action-tracker';
import type { MediaBillingPreview, ReplyImageState } from '@miniapp/shared';
import { formatDrawnImageNote } from './media-billing-label';

/** 上次没画出来的原因。图还在时说的是「这次改的没成」，旧图照常显示。 */
export function imageNote(state: ReplyImageState | undefined): string | null {
  if (!state?.error_code || state.pending) return null;
  if (state.error_code === 'chat_image_refused')
    return state.image ? '这样改画不了，换一句试试' : '这条回复画不了';
  if (state.error_code === 'chat_image_insufficient_balance') return '星尘不够，这张没画出来';
  return '没画出来，这张不算，再点一次';
}

export function ChatDrawButton({
  messageId,
  state,
  submitting,
  labelled = false,
  onDraw,
}: {
  messageId: string;
  state: ReplyImageState | undefined;
  submitting: boolean;
  /** 前期引导：按钮带字，标明第一张免费 */
  labelled?: boolean;
  onDraw: (messageId: string) => void;
}) {
  if (submitting || state?.pending) {
    return (
      <span
        role="status"
        title="正在画"
        className="inline-flex size-11 shrink-0 items-center justify-center rounded-full text-muted-foreground/70"
      >
        <Loader2 className="size-4 animate-spin" aria-hidden />
        <span className="sr-only">正在画</span>
      </span>
    );
  }
  // 整条被判为不能画（不是因为「改画面」那句话）：再点也没用，按钮收起来
  if (state?.error_code === 'chat_image_refused' && !state.image) return null;
  if (labelled) {
    return (
      <button
        type="button"
        onClick={() => {
          trackInstantInteraction('chat_image_generate', '/chat/:id');
          onDraw(messageId);
        }}
        className="group inline-flex min-h-11 shrink-0 items-center px-1 focus-visible:outline-none"
      >
        <span className="inline-flex h-[30px] items-center gap-1.5 rounded-full border border-primary/45 bg-primary/10 px-2.5 text-[12.5px] font-semibold text-primary transition-colors group-hover:bg-primary/15 group-active:bg-primary/20 group-focus-visible:ring-2 group-focus-visible:ring-ring">
          <ImagePlus className="size-4" strokeWidth={1.7} aria-hidden />
          画这一幕
          <span className="rounded-[5px] bg-primary px-[5px] text-[10.5px] leading-4 text-primary-foreground">
            免费
          </span>
        </span>
      </button>
    );
  }
  return (
    <button
      type="button"
      aria-label="画这一幕"
      title="画这一幕"
      onClick={() => onDraw(messageId)}
      className="inline-flex size-11 shrink-0 items-center justify-center rounded-full text-muted-foreground/70 transition-colors hover:bg-secondary hover:text-foreground active:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <ImagePlus className="size-4" strokeWidth={1.7} aria-hidden />
    </button>
  );
}

/** 第一次引导时递的卡：底图是模糊的角色封面（聊天页已经加载过），不是真的画面。 */
export function ChatDrawInvite({
  coverUrl,
  onDraw,
  onDismiss,
}: {
  coverUrl: string | null;
  onDraw: () => void;
  onDismiss: () => void;
}) {
  return (
    <div
      data-image-added=""
      className="relative mt-1.5 h-[150px] w-full max-w-[420px] overflow-hidden rounded-[14px] bg-neutral-800 text-white motion-safe:animate-in motion-safe:fade-in-0"
    >
      {coverUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={coverUrl}
          alt=""
          className="absolute inset-0 size-full scale-125 object-cover blur-[14px] brightness-[.65]"
        />
      ) : null}
      <div className="absolute inset-0 flex flex-col items-center justify-center gap-3">
        <p className="text-[15px] font-semibold">这一幕，画出来看看</p>
        <button
          type="button"
          onClick={onDraw}
          className="min-h-11 rounded-full bg-gradient-to-b from-[#f0d494] to-[#d1a061] px-6 text-[15px] font-bold text-[#28201a] transition-transform active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
        >
          免费画一张
        </button>
      </div>
      <button
        type="button"
        onClick={onDismiss}
        aria-label="关掉"
        className="absolute right-0 top-0 flex size-11 items-center justify-center text-white/75 hover:text-white"
      >
        <X className="size-4" aria-hidden />
      </button>
    </div>
  );
}

/** 回复最下面的图和一句小字。高度按图片尺寸先占好，图慢慢加载时下面的内容不会再动。 */
export function ChatReplyImageSlot({
  messageId,
  state,
  nextBilling,
  imageOnly = false,
  onView,
  onReload,
}: {
  messageId: string;
  state: ReplyImageState | undefined;
  nextBilling?: MediaBillingPreview;
  /** 纯净模式：只要图，不要小字 */
  imageOnly?: boolean;
  onView: (messageId: string) => void;
  onReload: (url: string) => void;
}) {
  const image = state?.image ?? null;
  const note = imageOnly ? null : imageNote(state);
  // 画过第二张就知道怎么收了，翻回免费那张时不再提
  const billingLabel =
    image && !imageOnly && state?.drawn_count === 1
      ? formatDrawnImageNote(image, nextBilling)
      : null;
  // 人在看着的时候才画好的，列表据此不把正在读的字顶走（use-chat-virtualizer）
  const startedEmpty = useRef(!image);
  if (!image && !note) return null;
  return (
    <div className="pt-1.5" data-image-added={image && startedEmpty.current ? '' : undefined}>
      {image ? (
        <button
          type="button"
          onClick={() => onView(messageId)}
          aria-label="看大图"
          style={{ aspectRatio: `${image.width} / ${image.height}` }}
          className="sentry-block block w-full max-w-[420px] overflow-hidden rounded-[14px] bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            key={image.id}
            src={image.url}
            alt="这一幕的画面"
            width={image.width}
            height={image.height}
            decoding="async"
            onError={() => onReload(image.url)}
            className="size-full object-cover motion-safe:animate-in motion-safe:fade-in-0"
          />
        </button>
      ) : null}
      {note ? (
        <p role="status" className="mt-1 text-[11px] leading-snug text-muted-foreground/80">
          {note}
        </p>
      ) : billingLabel ? (
        <p className="mt-1 text-[10px] leading-snug text-muted-foreground">{billingLabel}</p>
      ) : null}
    </div>
  );
}
