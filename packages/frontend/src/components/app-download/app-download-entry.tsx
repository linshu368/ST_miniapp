'use client';

import { useEffect, useState } from 'react';
import { useIsGuest } from '@/lib/auth/session';
import { isAndroidNativeHost } from '@/lib/policy/runtime-surface';
import { openExternalUrl } from '@/lib/telegram/hooks';

const FALLBACK_APP_DOWNLOAD_ORIGIN = 'https://api.themijing.com';
const APP_DOWNLOAD_PATH = '/api/client-update/android/download/apk/mijing-latest.apk';

/**
 * 国内直连 dl.themijing.com（Cloudflare R2）会触发 TLS RST；
 * 统一复用当前站点对应的 Railway 后端流式反代（Web 走 api.stmini.new.tg，TG 走 api.themijing.com），
 * 非 HTTPS 本地环境安全回退正式后端域，确保 Web 与 TG 首页均可免 VPN 直接拉起下载。
 */
function resolveAppDownloadUrl(): string {
  const configured = process.env.NEXT_PUBLIC_API_URL?.trim();
  if (configured) {
    try {
      const parsed = new URL(configured);
      if (parsed.protocol === 'https:' && !parsed.username && !parsed.password) {
        return `${parsed.origin}${APP_DOWNLOAD_PATH}`;
      }
    } catch {
      // ignore invalid env and fall back to production Railway origin
    }
  }
  return `${FALLBACK_APP_DOWNLOAD_ORIGIN}${APP_DOWNLOAD_PATH}`;
}

export const APP_DOWNLOAD_URL = resolveAppDownloadUrl();
const APP_ICON = '/app-icon.png';

/**
 * 只给安卓手机上、已登录、不在 APP 里的用户看：安装包只能装在安卓上，游客不放。
 * Telegram 与 Web 同一套；点了交给 openExternalUrl（Telegram 走外部浏览器，Web 直接下载）。
 */
function useShowAppDownload(): boolean {
  const guest = useIsGuest();
  const [android, setAndroid] = useState(false);
  useEffect(() => {
    setAndroid(/android/i.test(navigator.userAgent) && !isAndroidNativeHost());
  }, []);
  return android && !guest;
}

function AppIcon({ className }: { className: string }) {
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={APP_ICON} alt="" aria-hidden width={96} height={96} className={className} />;
}

/** 大厅顶栏「创作角色」旁的小胶囊，常驻、不可关闭。 */
export function AppDownloadPill() {
  if (!useShowAppDownload()) return null;
  return (
    <button
      type="button"
      aria-label="下载秘境 APP"
      onClick={() => openExternalUrl(APP_DOWNLOAD_URL)}
      className="group inline-flex min-h-11 shrink-0 items-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <span className="inline-flex h-[34px] items-center gap-1.5 whitespace-nowrap rounded-full border border-primary/45 bg-primary/[0.08] pl-[5px] pr-3 text-[12.5px] font-bold tracking-[0.04em] text-primary transition-opacity group-active:opacity-80 dark:border-[#f1dfc3]/40 dark:bg-[#d9b88a]/[0.08] dark:text-[#f1dfc3]">
        {/* 标题位放了两个分区，常见的 360 宽安卓放不下整句 */}
        <AppIcon className="size-6 rounded-full max-[339px]:hidden" />
        <span className="max-[339px]:pl-1.5">
          下载<span className="max-[389px]:hidden"> APP</span>
        </span>
      </span>
    </button>
  );
}

/** 「我的」页最下面的图标卡，常驻、不可关闭；整张卡都能点。 */
export function AppDownloadCard() {
  if (!useShowAppDownload()) return null;
  return (
    <section aria-label="下载秘境 APP" className="mt-6">
      <button
        type="button"
        onClick={() => openExternalUrl(APP_DOWNLOAD_URL)}
        className="flex w-full items-center gap-3 rounded-[20px] border border-primary/25 bg-[radial-gradient(120%_160%_at_0%_0%,hsl(var(--primary)/0.14),transparent_60%),hsl(var(--card))] px-3.5 py-3 text-left transition-opacity active:opacity-85 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <AppIcon className="size-[46px] shrink-0 rounded-[22%] shadow-[0_0_0_1px_rgb(242_212_167/0.25)]" />
        <span className="min-w-0 flex-1">
          <span className="block text-[15px] font-bold tracking-[0.04em]">秘境 APP</span>
          <span className="mt-0.5 block text-xs text-muted-foreground">不用 VPN，打开就能聊</span>
        </span>
        <span className="inline-flex h-8 shrink-0 items-center rounded-full bg-[linear-gradient(180deg,#eee2c7,#d0bc94)] px-4 text-[13px] font-bold tracking-[0.06em] text-[#33291b] shadow-[inset_0_1px_0_rgb(255_255_255/0.55),0_6px_16px_-6px_rgb(217_179_130/0.5)]">
          下载
        </span>
      </button>
    </section>
  );
}
