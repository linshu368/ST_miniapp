'use client';

import { ChevronDown, X } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { NOVEL_TAG_GROUPS } from '@miniapp/shared';

import { cn } from '@/lib/utils';
import { NovelSheet } from './novel-sheet';

function Chip({
  active,
  children,
  onClick,
  label,
}: {
  active: boolean;
  children: React.ReactNode;
  onClick: () => void;
  label?: string;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      aria-label={label}
      onClick={onClick}
      className={cn(
        'inline-flex min-h-9 shrink-0 items-center gap-1 rounded-full border px-3 text-xs transition-colors',
        active
          ? 'border-primary/45 bg-primary/10 text-primary'
          : 'border-border text-muted-foreground active:bg-foreground/5'
      )}
    >
      {children}
    </button>
  );
}

/** 横条放书最多的几个标签（后端按上架小说数给），其余从「全部标签」按分类选 */
export function NovelTagBar({
  tag,
  quickTags,
  onChange,
  onOpenAll,
}: {
  tag: string | null;
  quickTags: readonly string[];
  onChange: (tag: string | null) => void;
  onOpenAll: () => void;
}) {
  const picked = tag && !quickTags.includes(tag) ? tag : null;
  // 选中的标签滑进可见范围（例如从「全部标签」选完，横条还停在最右边）
  const bar = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = bar.current;
    const chip = el?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (!el || !chip) return;
    const left = chip.offsetLeft - 16;
    const right = chip.offsetLeft + chip.offsetWidth + 16 - el.clientWidth;
    if (el.scrollLeft > left) el.scrollTo({ left, behavior: 'smooth' });
    else if (el.scrollLeft < right) el.scrollTo({ left: right, behavior: 'smooth' });
  }, [tag]);
  return (
    <div
      ref={bar}
      className="relative flex gap-2 overflow-x-auto px-4 pb-1 pt-1.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
    >
      <Chip active={!tag} onClick={() => onChange(null)}>
        全部
      </Chip>
      {picked ? (
        <Chip active onClick={() => onChange(null)} label={`取消标签 ${picked}`}>
          {picked}
          <X className="size-3" aria-hidden />
        </Chip>
      ) : null}
      {quickTags.map((item) => (
        <Chip key={item} active={tag === item} onClick={() => onChange(tag === item ? null : item)}>
          {item}
        </Chip>
      ))}
      <Chip active={false} onClick={onOpenAll}>
        <span className="text-foreground">全部标签</span>
        <ChevronDown className="size-3.5 text-foreground" aria-hidden />
      </Chip>
    </div>
  );
}

export function NovelTagSheet({
  open,
  tag,
  onPick,
  onClose,
}: {
  open: boolean;
  tag: string | null;
  onPick: (tag: string) => void;
  onClose: () => void;
}) {
  return (
    <NovelSheet open={open} onClose={onClose} label="全部标签">
      <h2 className="mb-1 text-[15px] font-semibold">全部标签</h2>
      {NOVEL_TAG_GROUPS.map((group) => (
        <section key={group.name}>
          <h3 className="mb-2 mt-4 text-xs font-normal text-muted-foreground">{group.name}</h3>
          <div className="flex flex-wrap gap-2">
            {group.tags.map((item) => (
              <Chip key={item} active={tag === item} onClick={() => onPick(item)}>
                {item}
              </Chip>
            ))}
          </div>
        </section>
      ))}
    </NovelSheet>
  );
}
