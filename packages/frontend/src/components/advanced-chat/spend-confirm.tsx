'use client';

import { useCallback, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { useTelegramBackButton } from '@/lib/telegram';
import {
  needsSpendConfirm,
  snoozeSpendConfirm,
  useAdvancedChatStore,
  type SpendAction,
} from '@/stores/advanced-chat-store';

export const SPEND_LABELS: Record<SpendAction, string> = {
  regenerate: '重新生成',
  edit: '编辑后重新生成',
  continue_story: '继续剧情',
  continue_reply: '续写',
};

export type AskBeforeSpend = (action: SpendAction, run: () => void) => void;

/** 花星尘之前先问一句；设置里关掉、7 天内点过不再提醒、或者这一轮免费时直接做。 */
export function useSpendConfirm(credits: number | null) {
  const [pending, setPending] = useState<{ action: SpendAction; run: () => void } | null>(null);
  const price = useRef(credits);
  price.current = credits;
  const ask = useCallback<AskBeforeSpend>((action, run) => {
    if (needsSpendConfirm(useAdvancedChatStore.getState().prefs, action, price.current))
      setPending({ action, run });
    else run();
  }, []);
  return {
    ask,
    dialog: (
      <SpendDialog
        action={pending?.action ?? null}
        credits={credits}
        onClose={() => setPending(null)}
        onConfirm={() => {
          setPending(null);
          pending?.run();
        }}
      />
    ),
  };
}

function SpendDialog({
  action,
  credits,
  onClose,
  onConfirm,
}: {
  action: SpendAction | null;
  credits: number | null;
  onClose: () => void;
  onConfirm: () => void;
}) {
  const [snooze, setSnooze] = useState(false);
  const close = () => {
    setSnooze(false);
    onClose();
  };
  useTelegramBackButton(action ? close : null, 'dialog');
  return (
    <Dialog open={action !== null} onOpenChange={(open) => !open && close()}>
      <DialogContent
        showCloseButton={false}
        className="w-[calc(100%-3rem)] max-w-[340px] gap-3 rounded-3xl border-border p-5"
      >
        <DialogTitle className="text-[16px]">{action ? SPEND_LABELS[action] : ''}</DialogTitle>
        <DialogDescription className="text-[14px] text-muted-foreground">
          会消耗{credits === null ? '' : ` ${credits} `}星尘
          {action === 'regenerate' ? '，现在这版会留着，可以切回来' : null}
        </DialogDescription>
        <label className="flex min-h-10 items-center gap-2 text-[13px] text-muted-foreground">
          <input
            type="checkbox"
            checked={snooze}
            onChange={(event) => setSnooze(event.currentTarget.checked)}
            className="size-4 accent-primary"
          />
          7 天内不再提醒
        </label>
        <div className="grid grid-cols-2 gap-2">
          <Button type="button" variant="secondary" className="min-h-11 rounded-xl" onClick={close}>
            取消
          </Button>
          <Button
            type="button"
            className="min-h-11 rounded-xl"
            onClick={() => {
              if (snooze && action) snoozeSpendConfirm(action);
              setSnooze(false);
              onConfirm();
            }}
          >
            继续
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
