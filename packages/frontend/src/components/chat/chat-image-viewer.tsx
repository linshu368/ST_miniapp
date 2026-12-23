'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import { CHAT_IMAGE_CUSTOM_TEXT_MAX_CHARS } from '@miniapp/shared';
import { useSwipeToClose, useTyping } from '@/components/status-bar/use-status-gestures';
import type { ChatImageModel } from '@/hooks/use-chat-image';
import { useViewedImage } from '@/hooks/use-viewed-image';
import { suspendTelegramVerticalSwipes, useTelegramBackButton } from '@/lib/telegram';
import { useVisualViewportHeight } from '@/lib/use-visual-viewport-height';
import { ImageStage, ImageVersionStrip } from './chat-image-stage';
import { imageNote } from './chat-message-image';
import { formatImagePriceTag } from './media-billing-label';

const EXAMPLES = ['换正面特写', '换身衣服', '在窗边'];

function RedrawForm({
  text,
  drawing,
  note,
  onText,
  onSubmit,
}: {
  text: string;
  drawing: boolean;
  /** 价格，或上一次没画成的原因 */
  note: string;
  onText: (text: string) => void;
  onSubmit: () => void;
}) {
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (document.activeElement instanceof HTMLInputElement) document.activeElement.blur();
    if (!drawing) onSubmit();
  };
  return (
    <form onSubmit={submit} className="mx-auto w-full max-w-[520px] shrink-0 px-3 pb-3 pt-3">
      <div className="flex gap-2">
        <input
          value={text}
          onChange={(event) => onText(event.target.value)}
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
            onClick={() => onText(example)}
            className="min-h-8 rounded-full border border-border px-3 text-[13px] text-foreground/80"
          >
            {example}
          </button>
        ))}
      </div>
      <p role="status" className="mt-2 min-h-4 text-[11px] leading-4 text-muted-foreground">
        {note}
      </p>
    </form>
  );
}

/**
 * 看大图 + 「改画面」一句话重画。正在看哪张，就从哪张接着改；画的时候留在这里等，画好自动切过去。
 * 左右滑翻图，下滑、返回键、✕ 都能关（只有一张时右滑也能关）；正在打字时点图片只收键盘。
 */
export function ChatImageViewer({
  image: model,
  messageId,
}: {
  image: ChatImageModel;
  messageId: string;
}) {
  const [text, setText] = useState('');
  const [startError, setStartError] = useState<string | null>(null);
  const sentText = useRef('');
  const viewportHeight = useVisualViewportHeight();
  const typing = useTyping();
  const viewed = useViewedImage(model, messageId, () =>
    // 等图的时候可能已经在写下一句了，只清掉画完的这句
    setText((now) => (now === sentText.current ? '' : now))
  );
  const close = () => {
    viewed.settle();
    model.view(null);
  };
  const { panelRef, backdropRef, dismiss, handlers } = useSwipeToClose(close);
  useTelegramBackButton(() => dismiss(), 'dialog');
  // 下滑是关大图，不能让 Telegram 把整个小程序收起来
  useEffect(() => suspendTelegramVerticalSwipes(), []);

  const { state, images, current } = viewed;
  if (!current) return null;
  const drawing = Boolean(state?.pending) || model.submitting.has(messageId);
  const several = images.length + viewed.missing > 1;

  const redraw = () => {
    sentText.current = text;
    setStartError(null);
    viewed.follow();
    model.draw(messageId, {
      baseImageId: current.id,
      customText: text.trim() || undefined,
      onError: setStartError,
    });
  };

  return (
    <DialogPrimitive.Root open onOpenChange={(open) => (open ? undefined : dismiss())}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay ref={backdropRef} className="fixed inset-0 z-50 bg-black/95" />
        <DialogPrimitive.Content
          ref={(node) => {
            panelRef.current = node;
          }}
          {...(several ? {} : handlers)}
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
          <ImageStage
            images={images}
            current={current}
            onPick={viewed.pick}
            onClose={close}
            onLoadError={viewed.reload}
            panelRef={panelRef}
            backdropRef={backdropRef}
          />
          {(several || drawing) && !typing ? (
            <ImageVersionStrip
              images={images}
              missing={viewed.missing}
              currentId={current.id}
              unseenId={viewed.unseenId}
              drawing={drawing}
              onPick={viewed.pick}
            />
          ) : null}
          {model.canDraw ? (
            <RedrawForm
              text={text}
              drawing={drawing}
              note={
                (drawing ? null : (startError ?? imageNote(state))) ??
                formatImagePriceTag(model.billing, model.billingRefreshing, model.billingFailed)
              }
              onText={setText}
              onSubmit={redraw}
            />
          ) : null}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
