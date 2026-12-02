'use client';

import { useEffect, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { resolveRouteId } from '@/lib/policy/route-map';
import { useEffectivePolicy } from '@/lib/policy/use-effective-policy';
import { SurfaceUnavailableView } from './surface-unavailable-view';

/** 页面路由级端策略守卫：按 policy.routes 执行 allow / redirect / placeholder。 */
export function RoutePolicyGuard({
  pathname,
  children,
}: {
  pathname: string | null;
  children: ReactNode;
}) {
  const router = useRouter();
  const { policy } = useEffectivePolicy();
  const routeId = resolveRouteId(pathname);
  const routePolicy = routeId ? policy.routes[routeId] : undefined;
  const redirectTarget =
    routePolicy?.access === 'redirect' ? (routePolicy.redirect_to ?? '/characters') : null;

  useEffect(() => {
    if (redirectTarget && redirectTarget !== pathname) {
      router.replace(redirectTarget);
    }
  }, [pathname, redirectTarget, router]);

  if (routePolicy?.access === 'redirect') return null;
  if (routePolicy?.access === 'placeholder') {
    return (
      <SurfaceUnavailableView
        reason={routePolicy.reason}
        fallbackHref={routePolicy.redirect_to ?? '/characters'}
      />
    );
  }
  return <>{children}</>;
}
