'use client';

import { useEffect, useRef, useState } from 'react';
import { cn } from '@/lib/utils';

/** 与 Supabase「Email OTP Length」一致；改了那边这里要跟着改。 */
export const EMAIL_CODE_LENGTH = 6;

/**
 * 6 格验证码：底下是一个透明输入框，粘贴、系统短信/邮件自动填充都能一次填满；填满自动提交。
 */
export function CodeBoxes({
  checking,
  onComplete,
  resetKey,
}: {
  checking: boolean;
  onComplete: (code: string) => void;
  /** 变化时清空（验证失败后重输）。 */
  resetKey: number;
}) {
  const [value, setValue] = useState('');
  const [focused, setFocused] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setValue('');
    // 等抽屉滑入动画走完再聚焦，否则 iOS 键盘会把动画顶乱。
    const timer = window.setTimeout(() => input.current?.focus({ preventScroll: true }), 320);
    return () => window.clearTimeout(timer);
  }, [resetKey]);

  return (
    <label className="relative mt-[18px] block">
      <input
        ref={input}
        value={value}
        inputMode="numeric"
        autoComplete="one-time-code"
        maxLength={EMAIL_CODE_LENGTH}
        aria-label="验证码"
        disabled={checking}
        className="absolute inset-0 size-full border-0 bg-transparent text-base opacity-0 caret-transparent"
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        onChange={(event) => {
          const next = event.target.value.replace(/\D/g, '').slice(0, EMAIL_CODE_LENGTH);
          setValue(next);
          if (next.length === EMAIL_CODE_LENGTH) {
            input.current?.blur();
            onComplete(next);
          }
        }}
      />
      <span className="pointer-events-none grid grid-cols-6 gap-2" aria-hidden>
        {Array.from({ length: EMAIL_CODE_LENGTH }, (_, index) => {
          const current = focused && index === Math.min(value.length, EMAIL_CODE_LENGTH - 1);
          return (
            <span
              key={index}
              className={cn(
                'grid h-14 place-items-center rounded-[13px] border border-border bg-background text-2xl font-bold transition-colors',
                current && 'border-primary/80',
                checking && 'animate-pulse border-primary/50'
              )}
            >
              {value[index] ??
                (current ? <span className="h-6 w-0.5 animate-pulse bg-primary" /> : '')}
            </span>
          );
        })}
      </span>
    </label>
  );
}
