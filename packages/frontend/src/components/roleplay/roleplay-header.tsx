'use client';

import type { ReactNode } from 'react';
import Link from 'next/link';
import { PenLine } from 'lucide-react';

import { cn } from '@/lib/utils';
import { DiscoveryGuide } from '@/components/onboarding/discovery-guide';
import { CreatorInvitation } from '@/components/onboarding/creator-invitation';
import { VipRenewalStrip } from '@/components/vip/vip-renewal-strip';
import { AppDownloadPill } from '@/components/app-download/app-download-entry';

// 发现与对话已分别是底栏一级入口，顶部不再互相切换；大厅的标题位放两个分区。

export function RoleplayHeader({
  active,
  children,
  recommended = false,
  title,
  create,
}: {
  active: 'discover' | 'conversations';
  children?: ReactNode;
  recommended?: boolean;
  /** 大厅的分区标签和创作按钮，由大厅给 */
  title?: ReactNode;
  create?: ReactNode;
}) {
  // 发现页（大厅）2026-12 换成宋体题签 + 立体创作按钮；对话页顶部保持原样。
  const discover = active === 'discover';
  return (
    <>
      <header
        className={cn(
          'sticky top-0 z-30 w-full shrink-0 border-b pt-[calc(0.5rem+env(safe-area-inset-top))] pb-1',
          // 发现页吸顶头下方是持续滚动的海报网格，避开 backdrop-blur 减轻弱机 Android WebView 合成线程负担。
          discover
            ? 'border-transparent bg-background/[0.98]'
            : 'border-border/70 bg-background/95 backdrop-blur-xl'
        )}
      >
        {discover ? (
          <span aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden">
            <span className="absolute -left-24 -top-36 h-[300px] w-[380px] bg-[radial-gradient(closest-side,hsl(var(--primary)/0.13),transparent)]" />
          </span>
        ) : null}
        <div
          className={cn(
            'relative mx-auto flex w-full max-w-screen-xl gap-2 sm:px-6 lg:px-8',
            discover ? 'items-center pl-5 pr-4 pt-1' : 'px-4'
          )}
        >
          {discover ? (
            <>
              {title}
              <span className="ml-auto flex">
                <AppDownloadPill />
              </span>
              {create}
            </>
          ) : (
            <>
              <h1 className="relative flex min-h-11 min-w-20 items-center justify-center px-4 pb-2 text-sm font-semibold text-primary">
                对话
                <span
                  className="absolute inset-x-3 bottom-0 h-0.5 rounded-full bg-primary"
                  aria-hidden
                />
              </h1>
              <Link
                href="/creation/characters/new"
                aria-label="创作角色卡"
                className="group ml-auto inline-flex min-h-11 shrink-0 items-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#e4d5b6] focus-visible:ring-offset-2 focus-visible:ring-offset-background"
              >
                <span className="create-pill inline-flex h-9 items-center gap-1.5 rounded-full border border-[#f3e6c9]/35 bg-[linear-gradient(110deg,#e3d5b8,#cdbb95)] px-3 text-[13px] font-semibold text-[#382f20] shadow-[0_3px_12px_rgba(190,164,108,0.14)] transition-colors group-active:bg-[#c3af86] group-active:bg-none">
                  <PenLine className="size-3.5" strokeWidth={1.8} aria-hidden />
                  创作角色
                </span>
              </Link>
            </>
          )}
        </div>
        {children}
      </header>
      {/* 放在吸顶头部外面：跟着列表滚走，不常驻遮挡 */}
      {discover ? <VipRenewalStrip /> : null}
      <DiscoveryGuide conversations={active === 'conversations'} />
      {discover ? <CreatorInvitation recommended={recommended} /> : null}
    </>
  );
}
