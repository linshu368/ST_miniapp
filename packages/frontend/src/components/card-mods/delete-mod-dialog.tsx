'use client';

import type { CardModItem } from '@miniapp/shared';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { useTelegramBackButton } from '@/lib/telegram';
import { modTitle } from './mod-text';

export type DeleteTarget = Pick<CardModItem, 'id' | 'title' | 'visibility'>;

export function DeleteModDialog({
  target,
  pending,
  failed,
  onClose,
  onConfirm,
}: {
  target: DeleteTarget | null;
  pending: boolean;
  failed: boolean;
  onClose: () => void;
  onConfirm: (id: string) => void;
}) {
  const close = () => {
    if (!pending) onClose();
  };
  useTelegramBackButton(target ? close : null, 'dialog');
  return (
    <Dialog open={target !== null} onOpenChange={(open) => !open && close()}>
      <DialogContent
        showCloseButton={false}
        className="w-[calc(100%-3rem)] max-w-[340px] gap-3 rounded-3xl border-border p-5"
      >
        <DialogTitle className="text-[16px] leading-6 [overflow-wrap:anywhere]">
          删除「{modTitle(target?.title ?? '')}」？
        </DialogTitle>
        <DialogDescription className="text-[14px] text-muted-foreground">
          删了找不回来。{target?.visibility === 'public' ? '已经在用的人还能继续用。' : ''}
        </DialogDescription>
        {failed ? (
          <p role="alert" className="text-[12.5px] text-destructive">
            没删掉，请重试
          </p>
        ) : null}
        <div className="grid grid-cols-2 gap-2">
          <Button
            type="button"
            variant="secondary"
            className="min-h-11 rounded-xl"
            disabled={pending}
            onClick={close}
          >
            再想想
          </Button>
          <Button
            type="button"
            variant="destructive"
            className="min-h-11 rounded-xl"
            disabled={pending}
            onClick={() => target && onConfirm(target.id)}
          >
            {pending ? '删除中' : '删除'}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
