'use client';

import { useState, type FormEvent } from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import { CHAT_IMAGE_CUSTOM_TEXT_MAX_CHARS } from '@miniapp/shared';
import { useSwipeToClose } from '@/components/status-bar/use-status-gestures';
import type { ChatImageModel } from '@/hooks/use-chat-image';
import { useTelegramBackButton } from '@/lib/telegram';
import { useVisualViewportHeight } from '@/lib/use-visual-viewport-height';
import { formatMediaBillingPreview } from './media-billing-label';

const EXAMPLES = ['换正面特写', '换身衣服', '在窗边'];

/**
 * 看大图 + 「改画面」一句话重画。点了重画就回到对话，新图画好后换掉回复下面那张。
 * 右滑、返回键、✕ 都能关；正在打字时点图片只收键盘。
 */
export function ChatImageViewer({
  image: model,
  messageId,
}: {
  image: ChatImageModel;
  messageId: string;
}) {
  const [text, setText] = useState('');
  const viewportHeight = useVisualViewportHeight();
  const close = () => model.view(null);
  const { panelRef, backdropRef, dismiss, handlers } = useSwipeToClose(close);
  useTelegramBackButton(() => dismiss(), 'dialog');

  const state = model.byMessage.get(messageId);
  const image = state?.image;
  const drawing = Boolean(state?.pending) || model.submitting.has(messageId);
  if (!image) return null;

  const redraw = (event: FormEvent) => {
    event.preventDefault();
    if (drawing) return;
    model.draw(messageId, text.trim() || undefined);
    close();
  };

  return (
    <DialogPrimitive.Root open onOpenChange={(open) => (open ? undefined : dismiss())}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay ref={backdropRef} className="fixed inset-0 z-50 bg-black/95" />
        <DialogPrimitive.Content
          ref={(node) => {
            panelRef.current = node;
          }}
          {...handlers}
          aria-describedby={undefined}
          onOpenAutoFocus={(event) => event.preventDefault()}
          style={viewportHeight ? { height: viewportHeight } : undefined}
          className="dark fixed inset-x-0 top-0 z-50 flex h-[100dvh] touch-pan-y flex-col pb-[env(safe-area-inset-bottom)] pt-[env(safe-area-inset-top)] text-foreground outline-none"
        >
          <DialogPrimitive.Title className="sr-only">看大图</DialogPrimitive.Title>
          <div className="flex shrink-0 p-1">
            <button
              type="button"
              onClick={() => dismiss()}
              aria-label="关闭"
              className="grid size-11 place-items-center rounded-full text-white/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <X className="size-5" aria-hidden />
            </button>
          </div>
          <div
            className="flex min-h-0 flex-1 items-center justify-center px-3"
            onClick={() => {
              if (document.activeElement instanceof HTMLInputElement) document.activeElement.blur();
            }}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={image.url}
              alt="这一幕的画面"
              draggable={false}
              onError={() => model.reload(image.url)}
              className="sentry-block max-h-full max-w-full rounded-[14px] object-contain"
            />
          </div>
          {model.canDraw ? (
            <form
              onSubmit={redraw}
              className="mx-auto w-full max-w-[520px] shrink-0 px-3 pb-3 pt-3"
            >
              <div className="flex gap-2">
                <input
                  value={text}
                  onChange={(event) => setText(event.target.value)}
                  maxLength={CHAT_IMAGE_CUSTOM_TEXT_MAX_CHARS}
                  enterKeyHint="send"
                  aria-label="改画面"
                  placeholder="改一句，比如：换正面特写"
                  data-sentry-mask
                  className="h-11 min-w-0 flex-1 rounded-xl border border-border bg-card px-3 text-[16px] text-foreground placeholder:text-muted-foreground/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                />
                <button
                  type="submit"
                  disabled={drawing}
                  className="h-11 shrink-0 rounded-xl bg-primary px-4 text-[15px] font-semibold text-primary-foreground disabled:opacity-50"
                >
                  {drawing ? '正在画' : '重画'}
                </button>
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                {EXAMPLES.map((example) => (
                  <button
                    key={example}
                    type="button"
                    onClick={() => setText(example)}
                    className="min-h-8 rounded-full border border-border px-3 text-[13px] text-foreground/80"
                  >
                    {example}
                  </button>
                ))}
              </div>
              <p className="mt-2 text-[11px] text-muted-foreground">
                {formatMediaBillingPreview(
                  model.billing,
                  model.billingRefreshing,
                  model.billingFailed
                )}
              </p>
            </form>
          ) : null}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
