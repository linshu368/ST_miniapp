'use client';

import { useEffect, useState, type ComponentType, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
import { HelpButton } from '@/components/ui/help-button';
import { cn } from '@/lib/utils';

/**
 * 工具箱「对话设置」的模块卡片外壳：每个模块一种颜色——我的人设 = 主色金，补充设定 = 藕粉，
 * 回复要求 = 雾蓝，状态栏 = 鼠尾草绿。
 * Tailwind 需要完整类名才能生成，所以按色调写成映射，不拼接。
 */
export const TONES = {
  primary: {
    card: 'border-primary/20',
    open: 'border-primary/45',
    head: 'bg-gradient-to-r from-primary/[0.12] to-primary/[0.03]',
    icon: 'bg-primary/15 text-primary',
    tag: 'bg-primary/15 text-primary',
    accent: 'text-primary',
    chevron: 'text-primary/80',
    divider: 'border-primary/20',
  },
  mauve: {
    card: 'border-mauve/20',
    open: 'border-mauve/45',
    head: 'bg-gradient-to-r from-mauve/[0.12] to-mauve/[0.03]',
    icon: 'bg-mauve/15 text-mauve',
    tag: 'bg-mauve/15 text-mauve',
    accent: 'text-mauve',
    chevron: 'text-mauve/80',
    divider: 'border-mauve/20',
  },
  // 状态栏：鼠尾草绿，呼应状态卡底色，和人设金、补充设定藕粉一眼区分。
  sage: {
    card: 'border-success/20',
    open: 'border-success/45',
    head: 'bg-gradient-to-r from-success/[0.12] to-success/[0.03]',
    icon: 'bg-success/15 text-success',
    tag: 'bg-success/15 text-success',
    accent: 'text-success',
    chevron: 'text-success/80',
    divider: 'border-success/20',
  },
  // 回复要求（作者设计）：雾蓝。
  guide: {
    card: 'border-guide/20',
    open: 'border-guide/45',
    head: 'bg-gradient-to-r from-guide/[0.12] to-guide/[0.03]',
    icon: 'bg-guide/15 text-guide',
    tag: 'bg-guide/15 text-guide',
    accent: 'text-guide',
    chevron: 'text-guide/80',
    divider: 'border-guide/20',
  },
} as const;
type Tone = keyof typeof TONES;

/** 折叠状态只是本机偏好：存储不可用时按默认值渲染，不影响功能。 */
export function useFoldState(key: string, defaultOpen: boolean) {
  const storageKey = `st_miniapp_tools_fold_${key}`;
  const [open, setOpen] = useState(defaultOpen);
  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(storageKey);
      if (saved !== null) setOpen(saved === '1');
    } catch {
      // 隐私模式等读不到存储时沿用默认值。
    }
  }, [storageKey]);
  const toggle = () =>
    setOpen((value) => {
      try {
        window.localStorage.setItem(storageKey, value ? '0' : '1');
      } catch {
        // 写不进去只影响下次打开时的展开状态。
      }
      return !value;
    });
  return [open, toggle] as const;
}

export function ModuleCard({
  tone,
  icon: Icon,
  title,
  tag,
  help,
  summary,
  open,
  onToggle,
  action,
  children,
}: {
  tone: Tone;
  icon: ComponentType<{ className?: string }>;
  title: string;
  /** 卡头右侧放了开关的卡片空间紧，可以不带标签，把身份写进 summary。 */
  tag?: string;
  /** 收在小问号里的说明；一看就懂的不写。 */
  help?: string;
  summary: ReactNode;
  open: boolean;
  onToggle: () => void;
  /** 卡头右侧的直接操作（如开关），不展开也能点。 */
  action?: ReactNode;
  children: ReactNode;
}) {
  const t = TONES[tone];
  const [helpOpen, setHelpOpen] = useState(false);
  return (
    <section
      aria-label={title}
      className={cn('overflow-hidden rounded-2xl border bg-card', open ? t.open : t.card)}
    >
      <div className={cn('relative flex items-center gap-3 px-4 py-3.5', t.head)}>
        {/* 整条卡头都能点开；问号是另一个按钮，不能套在里面，所以这层铺在底下。 */}
        <button
          type="button"
          aria-expanded={open}
          aria-label={title}
          onClick={onToggle}
          className="absolute inset-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        />
        <span
          className={cn(
            'pointer-events-none flex size-9 shrink-0 items-center justify-center rounded-full',
            t.icon
          )}
        >
          <Icon className="size-[18px]" />
        </span>
        <span className="pointer-events-none min-w-0 flex-1">
          <span className="flex items-center gap-1.5 text-[14px] font-semibold text-foreground">
            {title}
            {tag ? (
              <span className={cn('rounded-full px-2 py-px text-[10px] font-medium', t.tag)}>
                {tag}
              </span>
            ) : null}
          </span>
          <span className="mt-0.5 block truncate text-[11px] leading-snug text-muted-foreground">
            {summary}
          </span>
        </span>
        {/* 放在右侧而不是标题旁：标题短时会落在卡头正中，容易误点。 */}
        {help ? (
          <HelpButton
            label={title}
            open={helpOpen}
            onToggle={() => setHelpOpen((value) => !value)}
            className="z-10"
          />
        ) : null}
        {action ? <span className="z-10 flex shrink-0 items-center">{action}</span> : null}
        <ChevronDown
          className={cn(
            'pointer-events-none size-4 shrink-0 transition-transform duration-150 motion-reduce:transition-none',
            t.chevron,
            open && 'rotate-180'
          )}
          aria-hidden
        />
      </div>
      {help && helpOpen ? (
        <p className="bg-muted/45 px-4 py-2 text-[12px] leading-5 text-muted-foreground">{help}</p>
      ) : null}
      {open ? (
        <div className={cn('border-t bg-muted/45 px-4 pb-4 pt-3', t.divider)}>{children}</div>
      ) : null}
    </section>
  );
}
