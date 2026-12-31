'use client';

import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';

/** 手机上编辑页的栏目：图标在上、文字在下。 */
export function PhoneTabs<T extends string>({
  tabs,
  tab,
  counts,
  onTab,
}: {
  tabs: ReadonlyArray<{ name: T; icon: LucideIcon }>;
  tab: T;
  counts: Partial<Record<T, number>>;
  onTab: (tab: T) => void;
}) {
  return (
    <nav role="tablist" aria-label="编辑栏目" className="flex px-1 pt-1">
      {tabs.map(({ name, icon: Icon }) => {
        const active = name === tab;
        const count = counts[name];
        return (
          <button
            key={name}
            type="button"
            role="tab"
            aria-selected={active}
            aria-label={name}
            onClick={() => onTab(name)}
            className={cn(
              'relative flex min-h-[60px] min-w-0 flex-auto flex-col items-center justify-center gap-1 whitespace-nowrap px-0.5 pb-1.5 text-[11px] text-muted-foreground max-[350px]:text-[10px]',
              active &&
                'bg-gradient-to-b from-transparent to-primary/10 font-bold text-primary after:absolute after:inset-x-[14%] after:bottom-0 after:h-[3px] after:rounded-t after:bg-primary'
            )}
          >
            <span className="relative">
              <Icon className="size-[21px]" strokeWidth={1.7} aria-hidden />
              {count ? (
                <em
                  aria-hidden
                  className={cn(
                    'absolute left-[calc(100%-5px)] top-[-5px] min-w-[15px] rounded-full bg-secondary px-1 text-center text-[9.5px] font-semibold not-italic leading-[15px] text-foreground',
                    active && 'bg-primary text-primary-foreground'
                  )}
                >
                  {count}
                </em>
              ) : null}
            </span>
            {name}
          </button>
        );
      })}
    </nav>
  );
}

/** 电脑上和其他操作排在同一行。 */
export function WideTabs<T extends string>({
  tabs,
  tab,
  counts,
  onTab,
}: {
  tabs: ReadonlyArray<{ name: T; icon: LucideIcon }>;
  tab: T;
  counts: Partial<Record<T, number>>;
  onTab: (tab: T) => void;
}) {
  return (
    <nav
      role="tablist"
      aria-label="编辑栏目"
      className="flex h-full min-w-0 items-center overflow-x-auto [scrollbar-width:none]"
    >
      {tabs.map(({ name }) => (
        <button
          key={name}
          type="button"
          role="tab"
          aria-selected={name === tab}
          aria-label={name}
          onClick={() => onTab(name)}
          className={cn(
            'relative flex h-full items-center shrink-0 gap-1 whitespace-nowrap px-2 text-[13px] text-muted-foreground transition-colors hover:text-foreground min-[1000px]:px-2.5 min-[1000px]:text-sm min-[1100px]:px-3',
            name === tab &&
              'font-semibold text-foreground after:absolute after:inset-x-2.5 after:bottom-0 after:h-0.5 after:rounded-full after:bg-primary'
          )}
        >
          {name}
          {counts[name] ? (
            <span className="rounded-full bg-foreground/10 px-1.5 text-[11px] font-normal leading-[18px]">
              {counts[name]}
            </span>
          ) : null}
        </button>
      ))}
    </nav>
  );
}

export function BarButton({
  label,
  title,
  disabled,
  onClick,
  children,
}: {
  label?: string;
  title?: string;
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={title}
      disabled={disabled}
      onClick={onClick}
      className="inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-lg bg-foreground/[0.06] px-3 text-[13px] hover:bg-foreground/[0.12] disabled:opacity-50"
    >
      {children}
    </button>
  );
}
