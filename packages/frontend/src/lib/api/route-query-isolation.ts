'use client';

import { useEffect, useRef } from 'react';
import { useQueryClient, type QueryKey } from '@tanstack/react-query';

type RouteQueryDomain = 'image-plaza' | 'characters' | 'profile';

const DOMAIN_QUERY_KEYS: Record<RouteQueryDomain, readonly QueryKey[]> = {
  'image-plaza': [['image-plaza']],
  // 离开大厅时取消未完成的批量社交数与角标查询，避免占着并发槽拖慢目标页。
  characters: [['character-social'], ['characters', 'latest-badge']],
  // 离开「我的」时取消次级查询，不阻塞下个 Tab 的关键数据。
  profile: [['bio-link'], ['community'], ['invite'], ['payment', 'plans']],
};

function getRouteQueryDomain(pathname: string | null): RouteQueryDomain | null {
  if (pathname === '/create' || pathname?.startsWith('/create/')) return 'image-plaza';
  if (pathname === '/characters') return 'characters';
  if (pathname === '/profile') return 'profile';
  return null;
}

/** Abort requests owned by the route being left so they cannot delay the next tab. */
export function useRouteQueryIsolation(pathname: string | null): void {
  const queryClient = useQueryClient();
  const previousDomainRef = useRef<RouteQueryDomain | null>(getRouteQueryDomain(pathname));

  useEffect(() => {
    const nextDomain = getRouteQueryDomain(pathname);
    const previousDomain = previousDomainRef.current;
    previousDomainRef.current = nextDomain;
    if (!previousDomain || previousDomain === nextDomain) return;

    for (const queryKey of DOMAIN_QUERY_KEYS[previousDomain]) {
      void queryClient.cancelQueries({ queryKey });
    }
  }, [pathname, queryClient]);

  useEffect(
    () => () => {
      const domain = previousDomainRef.current;
      if (!domain) return;
      for (const queryKey of DOMAIN_QUERY_KEYS[domain]) {
        void queryClient.cancelQueries({ queryKey });
      }
    },
    [queryClient]
  );
}
