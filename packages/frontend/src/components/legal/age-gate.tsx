'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { Check } from 'lucide-react';
import { AGE_GATE_VERSION } from '@miniapp/shared';

import { recordAgeGateConfirmation, useAgeGateStatus } from '@/lib/api/age-gate';
import { useProductAuth } from '@/lib/auth/session';
import { closeTelegramMiniApp } from '@/lib/telegram';
import { cn } from '@/lib/utils';

/**
 * 本机的确认记录：v = 协议版本；user = 已经记到哪个账号上（null = 还没记，如网页游客）。
 * 本机有当前版本的记录就直接进，不等网络。
 */
const STORAGE_KEY = 'st_age_gate';
type LocalRecord = { v: number; user: string | null };

function readLocal(): LocalRecord | null {
  try {
    const value = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null') as LocalRecord | null;
    return value?.v === AGE_GATE_VERSION ? value : null;
  } catch {
    return null;
  }
}

function writeLocal(record: LocalRecord): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(record));
  } catch {
    // 存不下（隐私模式等）只是下次再问一次。
  }
}

const PROMISES = ['我已年满 18 周岁', '角色和故事由 AI 生成，纯属虚构'];

/** 年龄确认：新用户第一次打开时弹（老用户由服务端按注册时间放过），协议页本身不弹。 */
export function AgeGateHost() {
  const pathname = usePathname();
  const session = useProductAuth((state) => state.session);
  const account = session && session.method !== 'guest' ? session.userId : null;
  const [local, setLocal] = useState<LocalRecord | null>(() => readLocal());
  const [minor, setMinor] = useState(false);
  const askServer = !local && account !== null;
  const status = useAgeGateStatus(askServer, account ?? 'none');
  const exempt = status.isSuccess && !status.data.required;

  // 服务端说不用弹（老用户 / 别的设备确认过）：记在本机，以后不再问。
  useEffect(() => {
    if (!account || !exempt) return;
    const record = { v: AGE_GATE_VERSION, user: account };
    writeLocal(record);
    setLocal(record);
  }, [account, exempt]);

  // 本机确认过但还没记到当前账号上（游客注册后、上次没记成功）：后台补记。
  useEffect(() => {
    if (!account || !local || local.user === account) return;
    let cancelled = false;
    void recordAgeGateConfirmation().then((recorded) => {
      if (!recorded || cancelled) return;
      const record = { v: AGE_GATE_VERSION, user: account };
      writeLocal(record);
      setLocal(record);
    });
    return () => {
      cancelled = true;
    };
  }, [account, local]);

  if (pathname.startsWith('/legal/')) return null;
  if (minor) return <MinorNotice />;
  if (local || exempt) return null;
  // 登录用户等服务端回话。读失败这次先不弹、不记本机，下次打开再问：
  // 宁可晚一次，也不能让老用户被打扰（前端常比后端先上线，旧后端会 404）。
  if (account && !status.data?.required) return null;

  return (
    <AgeGateCard
      onConfirm={() => {
        const record = { v: AGE_GATE_VERSION, user: null };
        writeLocal(record);
        setLocal(record);
      }}
      onMinor={() => {
        if (!closeTelegramMiniApp()) setMinor(true);
      }}
    />
  );
}

function AgeGateCard({ onConfirm, onMinor }: { onConfirm: () => void; onMinor: () => void }) {
  return (
    <DialogPrimitive.Root open>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-[10050] bg-[#0b090b]/60 backdrop-blur-md data-[state=open]:animate-in data-[state=open]:fade-in-0" />
        <DialogPrimitive.Content
          data-age-gate
          aria-describedby={undefined}
          onEscapeKeyDown={(event) => event.preventDefault()}
          onPointerDownOutside={(event) => event.preventDefault()}
          onInteractOutside={(event) => event.preventDefault()}
          onOpenAutoFocus={(event) => event.preventDefault()}
          className={cn(
            'dark fixed left-1/2 top-1/2 z-[10051] w-[calc(100%-40px)] max-w-[360px] -translate-x-1/2 -translate-y-1/2 rounded-[26px] px-5 pb-3.5 pt-7 text-center',
            'border border-[#d9b48a]/30 bg-[linear-gradient(180deg,#2c252b,#211c20)] shadow-[0_24px_60px_rgba(0,0,0,0.55)]',
            // 电脑上跟着宽屏配色走，手机保持暖金
            'pc:border-[#f3a295]/25',
            'data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95'
          )}
        >
          <span
            aria-hidden
            className="mx-auto grid size-[62px] place-items-center rounded-full border border-[#d9b48a]/60 bg-[radial-gradient(circle_at_50%_30%,#4a3a28,#1f1a1e)] text-[19px] font-bold text-[#f0dcb8] shadow-[0_0_0_6px_rgba(217,180,138,0.07)] pc:border-[#f3a295]/50 pc:bg-[radial-gradient(circle_at_50%_30%,#4d2a2c,#1f1a1e)] pc:text-[#f7cfc7] pc:shadow-[0_0_0_6px_rgba(243,162,149,0.07)]"
          >
            18+
          </span>
          <DialogPrimitive.Title className="mt-4 font-serif text-[22px] font-semibold tracking-[0.12em] text-[#ece3e7]">
            仅限 18 岁以上
          </DialogPrimitive.Title>
          <ul className="my-5 grid gap-2.5 text-left">
            {PROMISES.map((text) => (
              <li
                key={text}
                className="flex items-start gap-2.5 text-sm leading-[1.55] text-[#ece3e7]"
              >
                <span className="mt-0.5 grid size-[18px] shrink-0 place-items-center rounded-full bg-[#d9b48a]/15 text-[#d9b48a] pc:bg-[#f3a295]/15 pc:text-[#f3a295]">
                  <Check className="size-3" strokeWidth={3} aria-hidden />
                </span>
                {text}
              </li>
            ))}
          </ul>
          <button
            type="button"
            onClick={onConfirm}
            className={cn(
              'h-[50px] w-full rounded-full text-[15.5px] font-bold tracking-[0.08em] text-[#2b2119] transition-transform active:scale-[0.98]',
              'bg-[linear-gradient(180deg,#f0dfbf,#d4b78b)] shadow-[0_10px_28px_rgba(217,165,105,0.25)]',
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#f0dfbf] focus-visible:ring-offset-2 focus-visible:ring-offset-[#211c20]',
              'pc:bg-[#b1433e] pc:bg-none pc:text-[#fcf9f7] pc:shadow-none pc:hover:bg-[#bd4d48] pc:focus-visible:ring-[#f3a295]'
            )}
          >
            我已满 18 岁，进入
          </button>
          <p className="mt-3 text-[11.5px] leading-[1.7] text-[#a5959e]">
            进入即表示同意
            <Link href="/legal/terms" className="text-[#e6cfa6] pc:text-[#f3a295]">
              《用户协议》
            </Link>
            和
            <Link href="/legal/privacy" className="text-[#e6cfa6] pc:text-[#f3a295]">
              《隐私政策》
            </Link>
          </p>
          <button
            type="button"
            onClick={onMinor}
            className="mx-auto mt-1.5 block min-h-10 px-4 text-[13px] text-[#7d7178] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            未满 18 岁
          </button>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

/** 网页版点了「未满 18 岁」：整页只留一行字（小程序直接关闭，见上）。 */
function MinorNotice() {
  return (
    <div
      role="alert"
      className="fixed inset-0 z-[10052] grid place-items-center bg-background px-6 text-center text-sm text-muted-foreground"
    >
      未满 18 岁无法使用
    </div>
  );
}
