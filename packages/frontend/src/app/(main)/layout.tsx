'use client';

import dynamic from 'next/dynamic';
import { BottomNav, isBottomNavHidden } from '@/components/nav/bottom-nav';
import { isSideNavHidden } from '@/components/nav/side-nav';
import { usePathname } from 'next/navigation';
import { useRouteQueryIsolation } from '@/lib/api/route-query-isolation';
import { RoutePolicyGuard } from '@/components/policy/route-policy-guard';

// AccountActions 仅在 /profile 渲染，动态拆包避免拖入 /chats 与 /characters 冷启首包。
const AccountActions = dynamic(
  () => import('@/components/auth/account-actions').then((m) => m.AccountActions),
  { ssr: false }
);

export default function MainLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  useRouteQueryIsolation(pathname);
  const hideBottomNav = isBottomNavHidden(pathname);

  return (
    <>
      {/* 导航与内容共用安全区高度，隐藏时一同释放，避免空白或遮住末尾内容。 */}
      <div
        data-main-content
        data-side-nav-on={isSideNavHidden(pathname) ? undefined : ''}
        className={hideBottomNav ? undefined : 'pb-[var(--app-nav-space)]'}
      >
        <RoutePolicyGuard pathname={pathname}>{children}</RoutePolicyGuard>
        {pathname === '/profile' ? (
          <div className="mx-auto max-w-2xl px-5 pb-6">
            <AccountActions />
          </div>
        ) : null}
      </div>
      <BottomNav />
    </>
  );
}
