'use client';

import { ApiClientError } from '@/lib/api/client';
import { useStartGuestChat } from '@/lib/api/auth';

/**
 * 关掉抽屉会退掉它压的那条历史记录（异步）。要等这次返回落定再进对话，
 * 否则先跳进对话、再被这次返回带回原页面。没等到就 400ms 后照常进。
 */
function afterSheetClosed(close: () => void, next: () => void): void {
  let done = false;
  const run = () => {
    if (done) return;
    done = true;
    window.removeEventListener('popstate', run);
    next();
  };
  window.addEventListener('popstate', run);
  close();
  window.setTimeout(run, 400);
}

/** 注册抽屉（开始对话）下方的「先以游客身份聊聊」：建临时身份后关掉抽屉，接着进对话。 */
export function GuestChatOption({
  close,
  afterGuest,
  label,
}: {
  close: () => void;
  afterGuest: (() => void) | null;
  label?: string;
}) {
  const start = useStartGuestChat();
  const full = start.error instanceof ApiClientError && start.error.code === 'GUEST_CAPACITY';
  if (full)
    return (
      <p role="status" className="mt-4 text-center text-[13px] text-muted-foreground">
        今天游客名额满了，注册后就能聊
      </p>
    );
  return (
    <div className="mt-4 text-center">
      <button
        type="button"
        disabled={start.isPending}
        className="h-10 px-4 text-sm text-muted-foreground underline-offset-4 active:underline disabled:opacity-50"
        onClick={() =>
          start.mutate(undefined, {
            onSuccess: (session) => {
              if (session.method !== 'guest') return;
              if (afterGuest) afterSheetClosed(close, afterGuest);
              else close();
            },
          })
        }
      >
        {start.isPending ? '正在进入…' : label || '先以游客身份聊聊'}
      </button>
      {start.isError ? (
        <p role="alert" className="text-[13px] text-destructive">
          没能进入，请重试
        </p>
      ) : null}
    </div>
  );
}
