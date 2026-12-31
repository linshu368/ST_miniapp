'use client';

import { useRef } from 'react';
import { PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import { ADVANCED_IMPORT_PATH } from '@/components/advanced-card/paths';
import { CARD_MODS_PATH } from '@/components/card-mods/paths';
import { rememberSideNav } from '@/lib/appearance/side-nav';
import { cn } from '@/lib/utils';
import { NavLink, type NavBarProps } from './bottom-nav-shell';

// 自己有保存、离开提醒或要占满整屏的页面：侧栏一点就走，会绕过它们的提醒
const HIDDEN_PREFIXES = [
  '/watch',
  '/chat',
  '/create/studio',
  '/creation/characters',
  '/creation/advanced',
  '/creation/mods',
];

export function isSideNavHidden(pathname: string | null): boolean {
  if (!pathname || pathname === ADVANCED_IMPORT_PATH || pathname === CARD_MODS_PATH) return false;
  return (
    HIDDEN_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)) ||
    /^\/novels\/[^/]+\/read/.test(pathname)
  );
}

/** 电脑宽屏的左侧导航。收起还是展开由 desktop.css 按窗口宽度和用户选择决定。 */
export function SideNav({ items, activeIndex, hasUnread, ...link }: NavBarProps) {
  const nav = useRef<HTMLElement>(null);
  // 现在是宽是窄由样式按窗口决定，点的时候量一下再反过来
  const toggle = () => rememberSideNav((nav.current?.clientWidth ?? 0) < 120 ? 'full' : 'mini');
  return (
    <nav
      ref={nav}
      aria-label="主导航"
      className="side-nav fixed inset-y-0 left-0 z-40 hidden flex-col gap-1 px-3 py-4 pc:flex"
    >
      <div className="mb-3 flex h-10 items-center justify-between pl-2">
        <span className="side-nav-label text-xl font-semibold tracking-[0.12em]">秘境</span>
        <button
          type="button"
          aria-label="收起或展开侧栏"
          onClick={toggle}
          className="grid size-10 shrink-0 place-items-center rounded-lg text-muted-foreground hover:bg-foreground/10 hover:text-foreground"
        >
          <PanelLeftClose className="side-nav-when-full size-[18px]" aria-hidden />
          <PanelLeftOpen className="side-nav-when-mini size-[18px]" aria-hidden />
        </button>
      </div>
      {items.map((item, index) => (
        <NavLink
          key={item.id}
          item={item}
          {...link}
          className={cn(
            'relative flex h-11 items-center gap-3 rounded-lg px-3 text-[15px] text-foreground/80 transition-colors hover:bg-foreground/[0.07] hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
            index === activeIndex && 'bg-foreground/[0.12] font-medium text-foreground',
            item.id === 'creation' && index !== activeIndex && 'side-nav-create',
            item.id === 'profile' && 'mt-auto'
          )}
        >
          <span className="relative shrink-0">
            <item.Icon className="size-[21px]" />
            {item.id === 'profile' && hasUnread ? (
              <span
                role="status"
                aria-label="有未读消息"
                className="absolute -right-0.5 -top-0.5 size-1.5 rounded-full bg-rose"
              />
            ) : null}
          </span>
          <span className="side-nav-label truncate">{item.label}</span>
        </NavLink>
      ))}
    </nav>
  );
}
