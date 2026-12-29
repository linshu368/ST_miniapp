'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';

import { cn } from '@/lib/utils';
import { startPendingAction } from '@/lib/perf/action-tracker';
import { NOVELS_SECTION_HREF, type NovelsSection } from './library-navigation';

const SECTIONS: { id: NovelsSection; label: string }[] = [
  { id: 'novels', label: '小说' },
  { id: 'images', label: '影像' },
];

/**
 * 小说栏顶部「小说 | 影像」：两页各自渲染同一组切换，文字位置一致，切换时不跳。
 * 只是两条链接，不读 storage；「记住哪边」由两个页面挂载时各自写入。
 */
export function NovelsSectionTabs({
  active,
  onLeave,
  className,
}: {
  active: NovelsSection;
  /** 切到另一边之前调用（影像页用来保存返回位置） */
  onLeave?: () => void;
  className?: string;
}) {
  const router = useRouter();
  return (
    <nav aria-label="小说与影像" className={cn('flex', className)}>
      {SECTIONS.map(({ id, label }) => {
        const current = id === active;
        const href = NOVELS_SECTION_HREF[id];
        const warm = current ? undefined : () => router.prefetch(href);
        return (
          <Link
            key={id}
            href={href}
            prefetch={false}
            aria-current={current ? 'page' : undefined}
            onMouseEnter={warm}
            onFocus={warm}
            onTouchStart={warm}
            onClick={(event) => {
              // 已在这边：回到顶部，不重新进入
              if (current) {
                event.preventDefault();
                window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
                return;
              }
              onLeave?.();
              startPendingAction('novels_section_switch');
            }}
            className={cn(
              'relative flex min-h-11 min-w-16 items-center justify-center px-4 pb-2 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
              current ? 'font-semibold text-primary' : 'font-medium text-muted-foreground'
            )}
          >
            {label}
            {current ? (
              <span
                className="absolute inset-x-3 bottom-0 h-0.5 rounded-full bg-primary"
                aria-hidden
              />
            ) : null}
          </Link>
        );
      })}
    </nav>
  );
}
