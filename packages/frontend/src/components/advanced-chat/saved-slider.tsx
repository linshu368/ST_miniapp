'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';

/** 拖动停下这么久才存一次 */
const SAVE_DELAY_MS = 400;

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

/** 要存到服务器的滑杆：拖动时只改界面，停下才存；刚拖完就关面板也会存上。 */
export function SavedSlider({
  saved,
  onSave,
  display,
  ...props
}: Omit<Parameters<typeof Slider>[0], 'value' | 'onChange' | 'display'> & {
  saved: number;
  onSave: (value: number) => void;
  /** dirty：正在拖、还没存 */
  display: (value: number, dirty: boolean) => ReactNode;
}) {
  const [value, setValue] = useState(saved);
  const pending = useRef<number | null>(null);
  const save = useRef(onSave);
  save.current = onSave;
  // 存失败会退回原值，滑杆跟着回去
  useEffect(() => setValue(saved), [saved]);
  useEffect(() => {
    pending.current = value === saved ? null : value;
    if (value === saved) return;
    const timer = window.setTimeout(() => {
      pending.current = null;
      save.current(value);
    }, SAVE_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [value, saved]);
  useEffect(
    () => () => {
      if (pending.current !== null) save.current(pending.current);
    },
    []
  );
  return (
    <Slider
      {...props}
      value={value}
      display={display(value, value !== saved)}
      onChange={setValue}
    />
  );
}
