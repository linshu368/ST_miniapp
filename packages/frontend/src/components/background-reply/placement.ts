import { isBottomNavHidden } from '@/components/nav/bottom-nav-shell';

/**
 * 胶囊放哪：
 * - nav：有底栏的页面，底栏正上方；
 * - reader：小说阅读页贴底（菜单展开时阅读器写 --reply-pill-lift 把它抬高）；
 * - null：不显示。对话页自己就是回复的地方；底栏隐藏的二级页（会员、充值……）底部常有主按钮，不去压它。
 */
export type PillPlacement = 'nav' | 'reader' | null;

const READER_PATH = /^\/novels\/[^/]+\/read\/?$/;

export function pillPlacement(pathname: string | null): PillPlacement {
  if (!pathname) return null;
  if (pathname === '/chat' || pathname.startsWith('/chat/')) return null;
  if (READER_PATH.test(pathname)) return 'reader';
  if (isBottomNavHidden(pathname)) return null;
  return 'nav';
}

export function pillBottom(placement: Exclude<PillPlacement, null>): string {
  return placement === 'nav'
    ? // 底栏中间的「秘境」圆钮比底栏高出一截，再留出空隙
      'calc(var(--app-nav-space) + 26px)'
    : 'calc(max(16px, env(safe-area-inset-bottom)) + var(--reply-pill-lift, 0px))';
}

export function isReaderPath(pathname: string | null): boolean {
  return Boolean(pathname && READER_PATH.test(pathname));
}
