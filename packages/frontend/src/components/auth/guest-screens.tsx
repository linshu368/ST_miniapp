'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import { ChevronRight, Headphones, MessageCircle, UserRound } from 'lucide-react';
import { LOGIN_TITLES, requireAccount, type LoginReason } from '@/lib/auth/login-sheet';
import type { WebGuestPolicy } from '@/lib/growth/web-growth';
import { LegalLinks } from '@/components/legal/legal-links';

const loginButtonClass =
  'h-10 shrink-0 rounded-full bg-primary px-5 text-sm font-bold text-primary-foreground';

function LoginButton({ reason }: { reason: LoginReason }) {
  return (
    <button type="button" className={loginButtonClass} onClick={() => requireAccount(reason)}>
      登录 / 注册
    </button>
  );
}

/** 游客的「我的」：只留登录入口和客服（客服也要账号，点了弹登录）。 */
function GuestProfile() {
  return (
    <main
      data-app-shell="profile"
      className="relative mx-auto min-h-[calc(100dvh-var(--app-nav-space))] w-full max-w-lg bg-page px-4 pb-7 pt-[calc(env(safe-area-inset-top)+1.5rem)]"
    >
      <h1 className="sr-only">我的</h1>
      <header className="flex items-center gap-3.5 px-1 pb-6">
        <span className="grid size-14 shrink-0 place-items-center rounded-full bg-secondary text-muted-foreground">
          <UserRound className="size-6" aria-hidden />
        </span>
        <p className="min-w-0 flex-1 truncate text-lg font-semibold tracking-tight">游客</p>
        <LoginButton reason="account" />
      </header>
      <h2 className="px-1 pb-2 text-xs text-muted-foreground">服务与帮助</h2>
      <button
        type="button"
        className="flex w-full items-center gap-3 rounded-[20px] border border-border bg-surface px-4 py-3.5 text-left dark:border-white/[0.07]"
        onClick={() => requireAccount('feature')}
      >
        <span className="grid size-10 place-items-center rounded-full bg-secondary text-muted-foreground">
          <Headphones className="size-[18px]" aria-hidden />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-medium">客服小助手</span>
          <span className="block text-xs text-muted-foreground">遇到问题，来找我聊聊</span>
        </span>
        <ChevronRight className="size-4 text-muted-foreground" aria-hidden />
      </button>
      <LegalLinks />
    </main>
  );
}

function Centered({ children }: { children: ReactNode }) {
  return (
    <main className="mx-auto flex min-h-[calc(100dvh-var(--app-nav-space))] w-full max-w-lg flex-col items-center justify-center gap-4 px-6 text-center">
      {children}
    </main>
  );
}

/** 游客的「对话」：还没有对话，引去发现。 */
function GuestChats() {
  return (
    <Centered>
      <h1 className="sr-only">对话</h1>
      <MessageCircle className="size-10 text-muted-foreground/60" aria-hidden />
      <p className="text-sm text-muted-foreground">还没有对话</p>
      <Link
        href="/characters"
        className="h-10 rounded-full border border-border px-5 text-sm leading-10 text-foreground"
      >
        去发现
      </Link>
    </Centered>
  );
}

/** 只有自己账号里才有内容的页面（直链进来时）。 */
function MemberOnly({ reason }: { reason: LoginReason }) {
  return (
    <Centered>
      <p className="text-base font-semibold">
        {reason === 'account' ? '登录后查看' : LOGIN_TITLES[reason]}
      </p>
      <LoginButton reason={reason} />
      <Link href="/characters" className="text-sm text-muted-foreground">
        先去逛逛
      </Link>
    </Centered>
  );
}

/**
 * Web 游客访问这些页面时换成游客版，其余页面照常渲染（能看的都能看）。
 * 公开内容页不在这里：角色、小说、影像、心愿墙、作者页、会员页游客都能看。
 */
export function guestScreenFor(
  pathname: string,
  guestChat = false,
  policy?: WebGuestPolicy
): ReactNode | null {
  if (pathname === '/profile') return <GuestProfile />;
  // 游客实验可按分组限制部分公开栏目（如剧场/小说/心愿墙）以验证注册转化提升。
  if (policy?.gated_actions.includes('browse_dramas') && pathname.startsWith('/dramas'))
    return <MemberOnly reason="feature" />;
  if (policy?.gated_actions.includes('browse_novels') && pathname.startsWith('/novels'))
    return <MemberOnly reason="feature" />;
  if (policy?.gated_actions.includes('browse_wishes') && pathname.startsWith('/wishes'))
    return <MemberOnly reason="feature" />;
  // 选过「先以游客身份聊聊」：对话列表与对话页照常渲染，其余仍是游客版。
  if (guestChat && (pathname === '/chats' || pathname.startsWith('/chat/'))) return null;
  if (pathname === '/chats') return <GuestChats />;
  if (pathname.startsWith('/profile/')) return <MemberOnly reason="account" />;
  if (pathname === '/creation' || pathname.startsWith('/creation/'))
    return <MemberOnly reason="create" />;
  if (pathname.startsWith('/create/studio/')) return <MemberOnly reason="create" />;
  if (pathname.startsWith('/chat/')) return <MemberOnly reason="chat" />;
  return null;
}
