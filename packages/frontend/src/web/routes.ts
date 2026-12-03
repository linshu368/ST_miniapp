import type { ComponentType } from 'react';

export interface ScreenProps {
  params: Record<string, string>;
  searchParams: Record<string, string | string[]>;
}
type ScreenModule = { default: ComponentType<ScreenProps> };
// One route inventory is shared by navigation, direct entry and chunk preloading.
const screens = import.meta.glob<ScreenModule>('../app/**/page.tsx');

export const webRoutes = Object.entries(screens).map(([file, load]) => {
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
  return { path, pattern: new RegExp(`^${pattern}/?$`), names, load };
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
