'use client';

import { cn } from '@/lib/utils';

/** 编辑页和试聊页共用的顶部「编辑｜试聊」切换。 */
export function CreatorModeTabs({
  active,
  onEdit,
  onTest,
  testDimmed = false,
  className,
}: {
  active: 'edit' | 'test';
  onEdit?: () => void;
  onTest?: () => void;
  /** 还不能试（没保存过 / 缺开场白或背景）：看起来暗一点，点了由调用方给提示 */
  testDimmed?: boolean;
  className?: string;
}) {
  const tab = (key: 'edit' | 'test', label: string, onClick?: () => void) => (
    <button
      type="button"
      role="tab"
      aria-selected={active === key}
      onClick={active === key ? undefined : onClick}
      className={cn(
        'h-[30px] min-w-[66px] rounded-full px-3.5 text-[13px] text-muted-foreground transition-colors',
        active === key &&
          'bg-primary/10 font-semibold text-primary shadow-[inset_0_0_0_1px_hsl(var(--primary)/0.25)]',
        key === 'test' && testDimmed && active !== key && 'opacity-45'
      )}
    >
      {label}
    </button>
  );
  return (
    <div
      role="tablist"
      aria-label="编辑或试聊"
      className={cn('flex gap-0.5 rounded-full border border-border bg-card p-[3px]', className)}
    >
      {tab('edit', '编辑', onEdit)}
      {tab('test', '试聊', onTest)}
    </div>
  );
}
