import { lazy, type ComponentType } from 'react';

export interface ScreenProps {
  params: Record<string, string>;
  searchParams: Record<string, string | string[]>;
}
type ScreenModule = { default: ComponentType<ScreenProps> };
// One route inventory is shared by navigation, direct entry and chunk preloading.
const screens = import.meta.glob<ScreenModule>('../app/**/page.tsx');
const prefetchedPaths = new Set<string>();
/** 与 Next 一致：同一级里固定路径先于 `[参数]`，否则 `/x/import` 会被 `/x/[id]` 抢走 */
const precedence = (file: string) => file.replace(/\[/g, '\uffff');
const orderedScreens = Object.entries(screens).sort(([a], [b]) =>
  precedence(a) < precedence(b) ? -1 : 1
);

export const webRoutes = orderedScreens.map(([file, load]) => {
  const path = file.replace('../app', '').replace('/(main)', '').replace('/page.tsx', '');
  const names: string[] = [];
  const pattern = path
    .split('/')
    .map((part) => {
      if (!part.startsWith('[')) return part;
      names.push(part.slice(1, -1));
      return '([^/]+)';
    })
    .join('/');
  // 静态创建一次 React.lazy，避免每次路由参数或切页时重建组件引用导致子树卸载重挂与 Suspense 闪烁。
  const Component = lazy(load);
  return { path, pattern: new RegExp(`^${pattern}/?$`), names, load, Component };
});

export function matchWebRoute(pathname: string) {
  for (const route of webRoutes) {
    const match = pathname.match(route.pattern);
    if (!match) continue;
    const params: Record<string, string> = {};
    try {
      route.names.forEach((name, index) => {
        params[name] = decodeURIComponent(match[index + 1]!);
      });
    } catch {
      return null;
    }
    return { ...route, params };
  }
  return null;
}

/** 鼠标悬停或触控意图预取目标路由 chunk，每个路由模板最多触发一次。 */
export function prefetchWebRoute(pathname: string): void {
  const matched = matchWebRoute(pathname);
  if (!matched || prefetchedPaths.has(matched.path)) return;
  prefetchedPaths.add(matched.path);
  void matched.load().catch(() => {
    prefetchedPaths.delete(matched.path);
  });
}
