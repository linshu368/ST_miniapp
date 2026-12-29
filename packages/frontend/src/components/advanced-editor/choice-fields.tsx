'use client';

import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { Label } from './fields';

export function Chip({
  on,
  onClick,
  children,
  label,
}: {
  on: boolean;
  onClick: () => void;
  children: ReactNode;
  label?: string;
}) {
  return (
    <button
      type="button"
      aria-pressed={on}
      aria-label={label}
      onClick={onClick}
      className={cn(
        'inline-flex min-h-9 max-w-full items-center gap-1 rounded-full border px-3 text-[12.5px]',
        on
          ? 'border-primary/50 bg-primary/10 text-primary'
          : 'border-border bg-card text-muted-foreground'
      )}
    >
      {children}
    </button>
  );
}

export interface Option<T extends string | number> {
  value: T;
  label: string;
}

/** 一排可选项。multi 时点一下切换，至少留一个；单选时点了就换。 */
export function ChipGroup<T extends string | number>({
  label,
  options,
  value,
  onChange,
  required,
  allowEmpty,
}: {
  label: string;
  options: readonly Option<T>[];
  value: readonly T[];
  onChange: (value: T[]) => void;
  required?: boolean;
  /** 不传 = 单选 */
  allowEmpty?: boolean;
}) {
  const multi = allowEmpty !== undefined;
  const toggle = (item: T) => {
    if (!multi) return onChange([item]);
    const next = value.includes(item) ? value.filter((one) => one !== item) : [...value, item];
    if (next.length || allowEmpty) onChange(next);
  };
  return (
    <div role="group" aria-label={label}>
      <Label required={required}>{label}</Label>
      <div className="flex flex-wrap gap-2">
        {options.map((option) => (
          <Chip
            key={option.value}
            on={value.includes(option.value)}
            onClick={() => toggle(option.value)}
          >
            {option.label}
          </Chip>
        ))}
      </div>
    </div>
  );
}

export function Segmented<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: readonly T[];
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <div
      role="tablist"
      aria-label={label}
      className="flex flex-wrap rounded-[20px] border border-border bg-card p-[3px]"
    >
      {options.map((option) => (
        <button
          key={option}
          type="button"
          role="tab"
          aria-selected={option === value}
          onClick={() => onChange(option)}
          className={cn(
            'min-h-9 flex-auto whitespace-nowrap rounded-full px-2 text-[12.5px] text-muted-foreground',
            option === value &&
              'bg-primary/10 font-semibold text-primary shadow-[inset_0_0_0_1px_hsl(var(--primary)/0.25)]'
          )}
        >
          {option}
        </button>
      ))}
    </div>
  );
}

export function Toggle({
  on,
  label,
  onChange,
}: {
  on: boolean;
  label: string;
  onChange: (on: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      onClick={() => onChange(!on)}
      className="-my-1.5 grid h-11 w-12 shrink-0 place-items-center"
    >
      <span
        className={cn(
          'relative h-[22px] w-[38px] rounded-full transition-colors',
          on ? 'bg-primary' : 'bg-muted-foreground/35'
        )}
      >
        <span
          className={cn(
            'absolute left-[3px] top-[3px] size-4 rounded-full bg-white shadow transition-transform',
            on && 'translate-x-4'
          )}
        />
      </span>
    </button>
  );
}
