'use client';

import type { ReactNode } from 'react';

export function Slider({
  label,
  value,
  min,
  max,
  step,
  display,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  /** 右侧显示的当前值；给文字就同时念给读屏 */
  display: ReactNode;
  onChange: (value: number) => void;
}) {
  return (
    <div>
      <div className="flex min-h-7 items-center justify-between gap-3 text-[14px]">
        <span className="font-semibold">{label}</span>
        <span className="flex items-center gap-2 tabular-nums">{display}</span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        aria-label={label}
        aria-valuetext={typeof display === 'string' ? display : String(value)}
        onChange={(event) => onChange(Number(event.currentTarget.value))}
        className="mt-1 h-10 w-full accent-primary"
      />
    </div>
  );
}
