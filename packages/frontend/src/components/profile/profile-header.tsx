'use client';

import Link from 'next/link';
import { Bell, Crown, Moon, Sun } from 'lucide-react';

import { ProfileAvatar } from '@/components/profile/profile-avatar';
import { useThemeStore } from '@/stores/theme-store';
import { useUserProfileStore } from '@/stores/user-profile-store';
import { useProductAuth } from '@/lib/auth/session';
import { trackInstantInteraction } from '@/lib/perf/action-tracker';

const ICON_BUTTON =
  'relative grid size-11 shrink-0 place-items-center rounded-full bg-secondary text-muted-foreground transition hover:bg-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:bg-white/[0.04] dark:text-[#bcb2bb] dark:hover:bg-white/[0.08]';

/** 图标画的是点了之后会变成什么：夜间显示太阳，白天显示月亮。 */
function ThemeToggle() {
  const theme = useThemeStore((state) => state.theme);
  const toggle = useThemeStore((state) => state.toggle);
  const Icon = theme === 'night' ? Sun : Moon;
  return (
    <button
      type="button"
      aria-label={theme === 'night' ? '切换到白天' : '切换到夜间'}
      onClick={() => {
        trackInstantInteraction('theme_toggle', '/profile');
        toggle();
      }}
      className={ICON_BUTTON}
    >
      <Icon className="size-[18px]" aria-hidden />
    </button>
  );
}

export function ProfileHeader({
  userId,
  vipActive,
  hasUnread,
}: {
  userId: string | null;
  vipActive: boolean;
  hasUnread: boolean;
}) {
  const displayName = useUserProfileStore((s) => s.displayName);
  const account = useProductAuth((s) => s.session);
  const photoUrl = useUserProfileStore((s) => s.photoUrl);

  return (
    <header className="relative z-20 flex items-center gap-3.5 px-1 pb-6">
      <ProfileAvatar displayName={displayName} photoUrl={photoUrl} vipActive={vipActive} />
      <div className="min-w-0 flex-1">
        {/* 名字只在对话页的回复偏好里改（故事名字）；这里只展示，不提供编辑入口。 */}
        <p className="truncate text-lg font-semibold tracking-tight">{displayName}</p>
        <div className="flex min-w-0 items-center gap-2">
          {vipActive ? (
            <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-primary/25 bg-primary/10 px-1.5 py-0.5 text-[9px] font-bold text-primary">
              <Crown className="size-2.5" aria-hidden />
              VIP
            </span>
          ) : null}
          <p className="truncate text-[11px] tabular-nums text-muted-foreground">
            ID · {userId ?? account?.userId ?? '未连接'}
          </p>
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <ThemeToggle />
        <Link
          href="/profile/messages"
          aria-label={`消息中心${hasUnread ? '，有未读消息' : ''}`}
          className={ICON_BUTTON}
        >
          <Bell className="size-[18px]" aria-hidden />
          {hasUnread ? (
            <span className="absolute right-2.5 top-2 size-2 rounded-full bg-rose ring-2 ring-background" />
          ) : null}
        </Link>
      </div>
    </header>
  );
}
