'use client';

import { useRef } from 'react';
import { ImagePlus, Loader2 } from 'lucide-react';
import type { MediaBillingPreview, ReplyImageState } from '@miniapp/shared';
import { formatDrawnImageNote } from './media-billing-label';

/** 上次没画出来的原因。图还在时说的是「这次改的没成」，旧图照常显示。 */
export function imageNote(state: ReplyImageState | undefined): string | null {
  if (!state?.error_code || state.pending) return null;
  if (state.error_code === 'chat_image_refused')
    return state.image ? '这样改画不了，换一句试试' : '这条回复画不了';
  if (state.error_code === 'chat_image_insufficient_balance') return '星尘不够，这张没画出来';
  return '没画出来，没有扣星尘，可以再点一次';
}

export function ChatDrawButton({
  messageId,
  state,
  submitting,
  onDraw,
}: {
  messageId: string;
  state: ReplyImageState | undefined;
  submitting: boolean;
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
