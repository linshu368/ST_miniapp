'use client';

import type { ReactNode } from 'react';
import Link from 'next/link';
import { DEFAULT_NAVIGATION_TABS, type TabId } from '@miniapp/shared';
import { cn } from '@/lib/utils';
import { canPrefetchInBackground } from '@/lib/background-prefetch';
import { isSideNavHidden, SideNav } from './side-nav';
import { TAB_REGISTRY, type TabMeta } from './tab-registry';

export type NavItem = TabMeta & { center: boolean };

const HEAVY_ROUTE_HREFS = new Set<string>(['/creation', '/create']);
const EASE_OUT = 'ease-[cubic-bezier(0.22,1,0.36,1)]';

function underPrefix(pathname: string | null | undefined, prefix: string): boolean {
  return Boolean(pathname && (pathname === prefix || pathname.startsWith(`${prefix}/`)));
}

export function isCreationRoute(pathname: string | null | undefined): boolean {
  return underPrefix(pathname, '/creation');
}

/** 影像广场与作品详情（含生成页）：归在小说栏，和小说并列 */
export function isImagePlazaRoute(pathname: string | null | undefined): boolean {
  return underPrefix(pathname, '/create');
}

/** 底栏某一项是否覆盖该路径：小说含影像，剧场含放映与详情，其余按前缀。 */
function matchesNavItem(id: TabId, pathname: string | null | undefined): boolean {
  if (!pathname) return false;
  if (id === 'novels') return underPrefix(pathname, '/novels') || isImagePlazaRoute(pathname);
  if (id === 'creation') return isCreationRoute(pathname);
  if (id === 'dramas') return pathname.startsWith('/dramas') || pathname === '/watch';
  return pathname.startsWith(TAB_REGISTRY[id].href);
}

// 深层页面（支付流程、沉浸式输入页、消息与客服会话、放映与短剧详情）隐藏底部导航，让主内容拿满可视高度
const HIDDEN_PREFIXES = [
  '/watch',
  '/profile/recharge',
  '/profile/messages',
  '/profile/support',
  '/create/studio',
  '/creation/characters',
  '/creation/advanced',
  '/creation/mods',
  '/creators',
  '/creation/data',
  '/wishes',
  '/vip',
];

export function isBottomNavHidden(pathname: string | null) {
  return Boolean(
    pathname &&
    (HIDDEN_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)) ||
      /^\/dramas\/[^/]+/.test(pathname))
  );
}

/** 选中项下方的香槟光底：按当前可见 Tab 数量自适应宽度，只动 transform/opacity。 */
function ActivePill({ index, items }: { index: number; items: readonly NavItem[] }) {
  const count = Math.max(items.length, 1);
  const visible = index >= 0 && !items[index]?.center;
  return (
    <span
      aria-hidden="true"
      className={cn(
        'absolute left-[5px] top-[6px] h-[44px] rounded-[16px] bg-primary/10 transition-[transform,opacity] dark:bg-[#d9b88a]/[0.12] duration-[420ms] motion-reduce:transition-none',
        EASE_OUT
      )}
      style={{
        width: `calc(${100 / count}% - 10px)`,
        transform: `translateX(calc(${Math.max(index, 0)} * (100% + 10px)))`,
        opacity: visible ? 1 : 0,
      }}
    />
  );
}

function NavItemContent({
  item,
  active,
  showUnread,
}: {
  item: NavItem;
  active: boolean;
  showUnread: boolean;
}) {
  const { Icon, label, center } = item;
  const labelNode = (
    <span
      className={cn(
        'shrink-0 whitespace-nowrap text-xs leading-none tracking-[0.02em] transition-colors duration-200',
        active ? 'font-semibold text-primary dark:text-[#f1dfc3]' : 'font-medium'
      )}
    >
      {label}
    </span>
  );
  if (center) {
    return (
      <>
        {/* 凸出岛面的圆钮：行高固定 56px、底部对齐，超出部分向上溢出。选中时外圈提亮并带柔光。 */}
        <span
          className={cn(
            'grid h-[50px] w-[50px] shrink-0 place-items-center rounded-full bg-[radial-gradient(120%_120%_at_30%_20%,#fffaf1_0%,#efdfc6_75%)] text-primary transition-[box-shadow,transform] duration-300 group-active:scale-[0.94] motion-reduce:transition-none dark:bg-[radial-gradient(120%_120%_at_30%_20%,#3a3029_0%,#1d1a1c_60%)] dark:text-[#d9b88a]',
            active
              ? 'shadow-[0_0_0_1px_#c79a5c,0_8px_18px_rgba(120,85,35,0.28)] dark:shadow-[0_0_0_1px_rgba(241,223,195,0.7),0_0_22px_rgba(217,184,138,0.36),0_8px_20px_rgba(0,0,0,0.6)]'
              : 'shadow-[0_0_0_1px_#e0c9a4,0_6px_14px_rgba(120,85,35,0.16)] dark:shadow-[0_0_0_1px_rgba(217,184,138,0.35),0_8px_20px_rgba(0,0,0,0.6)]'
          )}
        >
          <Icon className="h-[25px] w-[25px]" />
        </span>
        {labelNode}
      </>
    );
  }
  return (
    <>
      <span
        className={cn(
          'relative shrink-0 transition-[color,transform] duration-200 group-active:scale-[0.9] motion-reduce:transition-none',
          active ? 'text-primary dark:text-[#d9b88a]' : undefined
        )}
      >
        <Icon className="h-[23px] w-[23px]" />
        {showUnread ? (
          <span
            role="status"
            aria-label="有未读消息"
            className="absolute -right-0.5 -top-0.5 h-1.5 w-1.5 rounded-full bg-rose ring-2 ring-card dark:bg-[#d9919b] dark:ring-[#1b191b]"
          />
        ) : null}
      </span>
      {labelNode}
    </>
  );
}

interface NavLinkProps {
  item: NavItem;
  pathname: string;
  onIntent?: (href: string) => void;
  onNavigate?: (event: React.MouseEvent<HTMLAnchorElement>, href: string, current: boolean) => void;
  className: string;
  children: ReactNode;
}

/** 底栏和侧栏共用：预取、回到顶部、当前项这些行为只写一处。 */
export function NavLink({
  item: { id, href, label },
  pathname,
  onIntent,
  onNavigate,
  className,
  children,
}: NavLinkProps) {
  const current = matchesNavItem(id, pathname);
  const prefetchOnIntent = () => {
    if (!current && (!HEAVY_ROUTE_HREFS.has(href) || canPrefetchInBackground())) onIntent?.(href);
  };
  return (
    <Link
      href={href}
      prefetch={false}
      // 角色大厅与对话列表各自恢复滚动位置，不让路由切换先滚回顶部。
      scroll={href === '/characters' || href === '/chats' ? false : undefined}
      // 导航常驻；关闭视口自动预取，只在明确 hover/focus/touch 意图时拉目标路由。
      onMouseEnter={prefetchOnIntent}
      onFocus={prefetchOnIntent}
      onTouchStart={prefetchOnIntent}
      onClick={(event) => onNavigate?.(event, href, current)}
      aria-current={current ? 'page' : undefined}
      aria-label={label}
      // 后台回复一次性引导替用户点「小说」时找它
      data-reply-tour={id === 'novels' ? 'tab-novels' : undefined}
      className={className}
    >
      {children}
    </Link>
  );
}

/** 启动时只复用导航展示，不读取身份、storage 或挂业务 query。 */
export function BottomNavShell({
  pathname,
  highlighted = pathname,
  hasUnread = false,
  tabs = DEFAULT_NAVIGATION_TABS,
  centerTab = 'characters',
  hrefOverrides,
  onIntent,
  onNavigate,
}: {
  pathname: string;
  highlighted?: string | null;
  hasUnread?: boolean;
  tabs?: readonly TabId[];
  centerTab?: TabId | null;
  /** 某项改指向别处（小说项指向上次停的那边）；启动框架不传，Shell 本身不读 storage */
  hrefOverrides?: Partial<Record<TabId, string>>;
} & Pick<NavLinkProps, 'onIntent' | 'onNavigate'>) {
  const visibleItems: NavItem[] = (tabs.length > 0 ? tabs : DEFAULT_NAVIGATION_TABS).map((id) => ({
    ...TAB_REGISTRY[id],
    href: hrefOverrides?.[id] ?? TAB_REGISTRY[id].href,
    center: centerTab === id,
  }));
  const activeIndex = visibleItems.findIndex(({ id }) => matchesNavItem(id, highlighted));
  const link = { pathname, onIntent, onNavigate };
  // 两套都画出来由 CSS 二选一，窗口拉宽拉窄时不用等脚本
  return (
    <>
      {isBottomNavHidden(pathname) ? null : (
        <BottomBar items={visibleItems} activeIndex={activeIndex} hasUnread={hasUnread} {...link} />
      )}
      {isSideNavHidden(pathname) ? null : (
        <SideNav items={visibleItems} activeIndex={activeIndex} hasUnread={hasUnread} {...link} />
      )}
    </>
  );
}

export interface NavBarProps extends Pick<NavLinkProps, 'pathname' | 'onIntent' | 'onNavigate'> {
  items: readonly NavItem[];
  activeIndex: number;
  hasUnread: boolean;
}

function BottomBar({ items, activeIndex, hasUnread, ...link }: NavBarProps) {
  return (
    // 不用 backdrop-blur：导航悬浮在持续滚动、带流光动画的列表上方，模糊要每帧重采样背后内容，
    // 弱机 WebView 上会占满合成线程。岛外只铺一层静态渐隐，让内容自然沉到岛下。
    <div
      className="pointer-events-none fixed inset-x-0 bottom-0 z-40 flex justify-center pc:hidden bg-[linear-gradient(to_bottom,hsl(var(--background)/0),hsl(var(--background)/0.94)_45%,hsl(var(--background)))] dark:bg-[linear-gradient(to_bottom,rgba(25,23,26,0),rgba(25,23,26,0.94)_45%,#19171a)]"
      style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
    >
      <nav aria-label="主导航" className="relative h-[var(--app-nav-height)] w-full max-w-lg">
        {/* 有底部安全区时岛下沉一点，避免 iOS 上离 Home 条过远；没有时保留 10px 悬浮间距。 */}
        <div
          className="pointer-events-auto absolute inset-x-3 grid h-14 grid-rows-[3.5rem] rounded-[22px] bg-[linear-gradient(180deg,#ffffff,#fdfbfc)] text-muted-foreground shadow-[inset_0_0_0_1px_hsl(var(--border)),0_10px_26px_rgba(60,40,55,0.14)] dark:bg-[linear-gradient(180deg,#221f22,#181618)] dark:text-[#b3a8ae] dark:shadow-[inset_0_0.5px_0_rgba(241,223,195,0.16),0_12px_28px_rgba(0,0,0,0.55)]"
          style={{
            bottom: 'calc(0.625rem - min(env(safe-area-inset-bottom), 1rem))',
            gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))`,
          }}
        >
          <ActivePill index={activeIndex} items={items} />
          {items.map((item, index) => (
            <NavLink
              key={item.id}
              item={item}
              {...link}
              className={cn(
                'group relative flex h-14 min-w-0 flex-col items-center justify-end rounded-[16px] pb-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring dark:focus-visible:ring-[#d9b88a]/70',
                item.center
                  ? 'gap-[3px]'
                  : 'gap-[5px] hover:text-foreground dark:hover:text-[#eee7e2]'
              )}
            >
              <NavItemContent
                item={item}
                active={index === activeIndex}
                showUnread={item.href === '/profile' && hasUnread}
              />
            </NavLink>
          ))}
        </div>
      </nav>
    </div>
  );
}
