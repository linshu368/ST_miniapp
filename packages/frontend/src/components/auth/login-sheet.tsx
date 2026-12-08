'use client';

import { useEffect, useRef, type PointerEvent } from 'react';
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet';
import { LOGIN_TITLES, useLoginSheet } from '@/lib/auth/login-sheet';
import { safeAuthReturn } from '@/lib/auth/session';
import { useWebGrowthPolicy } from '@/lib/growth/web-growth';
import { EmailSigninForm } from './email-signin-form';
import { GuestChatOption } from './guest-chat-option';

const SHEET_STATE = 'st-login-sheet';

/**
 * 返回键先关抽屉：打开时压一条同地址的历史记录，按返回就只关抽屉、不离开页面；
 * 用别的方式关掉时把这条记录退掉，历史不留垃圾。
 */
function useBackCloses(open: boolean, close: () => void) {
  const pushed = useRef(false);
  useEffect(() => {
    if (!open) return;
    window.history.pushState({ [SHEET_STATE]: true }, '');
    pushed.current = true;
    const onPop = () => {
      pushed.current = false;
      close();
    };
    window.addEventListener('popstate', onPop);
    return () => {
      window.removeEventListener('popstate', onPop);
      if (
        pushed.current &&
        (window.history.state as Record<string, unknown> | null)?.[SHEET_STATE]
      ) {
        pushed.current = false;
        window.history.back();
      }
    };
  }, [open, close]);
}

/** 按住顶部小横条往下拖，过 90px 松手就收起。 */
function useDragDown(close: () => void) {
  const panel = useRef<HTMLDivElement>(null);
  const start = useRef<number | null>(null);
  const offset = useRef(0);
  const move = (dy: number, animate: boolean) => {
    if (!panel.current) return;
    panel.current.style.transition = animate ? 'transform 200ms ease-out' : 'none';
    panel.current.style.transform = dy ? `translateY(${dy}px)` : '';
  };
  return {
    panel,
    handle: {
      onPointerDown: (event: PointerEvent<HTMLDivElement>) => {
        start.current = event.clientY;
        offset.current = 0;
        event.currentTarget.setPointerCapture(event.pointerId);
      },
      onPointerMove: (event: PointerEvent<HTMLDivElement>) => {
        if (start.current === null) return;
        offset.current = Math.max(0, event.clientY - start.current);
        move(offset.current, false);
      },
      onPointerUp: () => {
        if (start.current === null) return;
        start.current = null;
        if (offset.current > 90) close();
        else move(0, true);
      },
      onPointerCancel: () => {
        start.current = null;
        move(0, true);
      },
    },
  };
}

/** 全局登录抽屉（只挂在 Web）。游客点了要账号的操作时由 requireAccount / 请求守卫打开。 */
export function LoginSheetHost() {
  const reason = useLoginSheet((state) => state.reason);
  const close = useLoginSheet((state) => state.close);
  const afterGuest = useLoginSheet((state) => state.afterGuest);
  const growthLoaded = useWebGrowthPolicy((state) => state.loaded);
  const growthPolicy = useWebGrowthPolicy((state) => state.policy);
  const open = reason !== null;
  useBackCloses(open, close);
  const drag = useDragDown(close);
  const customCopy =
    growthLoaded && (reason === 'chat' || reason === 'chat-limit')
      ? growthPolicy.login_wall_copy
      : null;
  const titleText =
    (reason === 'chat-limit' && customCopy?.title) ||
    (reason === 'chat' && !growthPolicy.guest_chat_enabled && customCopy?.title) ||
    (reason ? LOGIN_TITLES[reason] : '');
  return (
    <Sheet open={open} onOpenChange={(next) => (next ? undefined : close())}>
      <SheetContent
        ref={drag.panel}
        side="bottom"
        aria-describedby={undefined}
        className="rounded-t-3xl px-5 pb-[calc(26px+env(safe-area-inset-bottom))] shadow-[0_-20px_50px_hsl(0_0%_0%/0.4)]"
        onOpenAutoFocus={(event) => event.preventDefault()}
      >
        <div className="grid h-[26px] cursor-grab touch-none place-items-center" {...drag.handle}>
          <i className="h-1 w-[38px] rounded-full bg-muted-foreground/45" />
        </div>
        <SheetTitle className="mt-1 text-xl font-bold tracking-[0.02em]">{titleText}</SheetTitle>
        {customCopy?.subtitle ? (
          <p className="mt-1 text-sm text-muted-foreground">{customCopy.subtitle}</p>
        ) : null}
        {open ? (
          <EmailSigninForm
            returnTo={safeAuthReturn(window.location.pathname + window.location.search)}
          />
        ) : null}
        {reason === 'chat' && growthPolicy.guest_chat_enabled ? (
          <GuestChatOption
            close={close}
            afterGuest={afterGuest}
            label={customCopy?.guest_cta_text}
          />
        ) : null}
      </SheetContent>
    </Sheet>
  );
}
