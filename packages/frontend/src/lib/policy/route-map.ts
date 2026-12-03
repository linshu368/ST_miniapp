import type { RouteId } from '@miniapp/shared';

function matchesPrefix(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

/** 将应用路径映射为受控 RouteId；具体子路由优先于父路由匹配。 */
export function resolveRouteId(pathname: string | null | undefined): RouteId | null {
  if (!pathname) return null;
  if (matchesPrefix(pathname, '/auth')) return 'auth';
  if (matchesPrefix(pathname, '/profile/invite')) return 'profile_invite';
  if (matchesPrefix(pathname, '/profile/recharge')) return 'profile_recharge';
  if (matchesPrefix(pathname, '/profile')) return 'profile';
  if (matchesPrefix(pathname, '/characters')) return 'characters';
  if (matchesPrefix(pathname, '/chats') || matchesPrefix(pathname, '/chat')) return 'chats';
  if (matchesPrefix(pathname, '/novels')) return 'novels';
  if (matchesPrefix(pathname, '/dramas') || pathname === '/watch') return 'dramas';
  if (matchesPrefix(pathname, '/creation') || matchesPrefix(pathname, '/create')) return 'creation';
  if (matchesPrefix(pathname, '/vip')) return 'vip';
  if (matchesPrefix(pathname, '/wishes')) return 'wishes';
  return null;
}
