import { useMemo, useSyncExternalStore } from 'react';
import { matchWebRoute } from './routes';
import { readBrowserLandingPath } from '@/lib/landing-route';
import { markPageNavigationStart } from '@/lib/perf/page-tracker';

const CHANGE = 'st-web-navigation';
function subscribe(listener: () => void) {
  window.addEventListener('popstate', listener);
  window.addEventListener(CHANGE, listener);
  return () => {
    window.removeEventListener('popstate', listener);
    window.removeEventListener(CHANGE, listener);
  };
}
const snapshot = () => window.location.pathname + window.location.search;

export function usePathname(): string {
  return useSyncExternalStore(subscribe, snapshot, () => '/').split('?')[0]!;
}

export function useSearchParams(): URLSearchParams {
  const url = useSyncExternalStore(subscribe, snapshot, () => '/');
  return useMemo(() => new URLSearchParams(url.split('?').slice(1).join('?')), [url]);
}

export function useParams<
  T extends Record<string, string | string[]> = Record<string, string>,
>(): T {
  const path = usePathname();
  return useMemo(() => (matchWebRoute(path)?.params ?? {}) as T, [path]);
}

function navigate(href: string, replace: boolean, options?: { scroll?: boolean }) {
  const url = new URL(href, window.location.href);
  if (url.origin !== window.location.origin || !['http:', 'https:'].includes(url.protocol))
    throw new Error('Navigation must remain on this site');
  const path = url.pathname === '/' ? readBrowserLandingPath() : url.pathname;
  // 与 Next.js instrumentation-client 对齐：编程式 router.push/replace 也标记点击起点，
  // 避免 Web 与 Android App 端切页回落到 mount 而漏计 st_page_navigation。
  if (path !== window.location.pathname) {
    markPageNavigationStart(path + url.search + url.hash);
  }
  window.history[replace ? 'replaceState' : 'pushState'](null, '', path + url.search + url.hash);
  window.dispatchEvent(new Event(CHANGE));
  if (options?.scroll !== false) window.scrollTo(0, 0);
}
const router = {
  push: (href: string, options?: { scroll?: boolean }) => navigate(href, false, options),
  replace: (href: string, options?: { scroll?: boolean }) => navigate(href, true, options),
  back: () => window.history.back(),
  forward: () => window.history.forward(),
  refresh: () => window.location.reload(),
  prefetch: (href: string) => {
    void matchWebRoute(new URL(href, window.location.href).pathname)
      ?.load()
      .catch(() => {});
  },
};
export function useRouter() {
  return router;
}
export function useSelectedLayoutSegments() {
  return usePathname().split('/').filter(Boolean);
}
export function redirect(href: string): never {
  window.location.replace(href);
  throw new Error('Redirecting');
}
