'use client';

import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { useDeleteConversationMutation } from '@/lib/api/conversations';
import { useTelegramBackButton } from '@/lib/telegram';

export function DeleteConversationDialog({
  open,
  sessionId,
  onClose,
  onDeleted,
}: {
  open: boolean;
  sessionId: string | null;
  onClose: () => void;
  onDeleted: () => void;
}) {
  const { mutate, isPending, isError, reset } = useDeleteConversationMutation();
  const close = () => {
    if (isPending) return;
    reset();
    onClose();
  };
  useTelegramBackButton(open ? close : null, 'dialog');
  return (
    <Dialog open={open} onOpenChange={(next) => !next && close()}>
      <DialogContent
        showCloseButton={false}
        className="w-[calc(100%-3rem)] max-w-[340px] gap-3 rounded-3xl border-border p-5"
      >
        <DialogTitle className="text-[16px]">删除这段对话？</DialogTitle>
        <DialogDescription className="text-[14px] text-muted-foreground">
          删除后找不回来
        </DialogDescription>
        {isError ? (
          <p role="alert" className="text-[12.5px] text-destructive">
            没删掉，请重试
          </p>
        ) : null}
        <div className="grid grid-cols-2 gap-2">
          <Button
            type="button"
            variant="secondary"
            className="min-h-11 rounded-xl"
            disabled={isPending}
            onClick={close}
          >
            取消
          </Button>
          <Button
            type="button"
            variant="destructive"
            className="min-h-11 rounded-xl"
            disabled={isPending || !sessionId}
            onClick={() =>
              mutate(sessionId!, {
                onSuccess: () => {
                  onClose();
                  onDeleted();
                },
              })
            }
          >
            {isPending ? '删除中' : '删除'}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
