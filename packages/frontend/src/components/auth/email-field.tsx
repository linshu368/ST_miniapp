'use client';

import { useEffect, useRef, type ReactNode } from 'react';

const DOMAINS = ['gmail.com', 'qq.com', '163.com', 'outlook.com', 'icloud.com', 'hotmail.com'];
const LAST_EMAIL_KEY = 'st_last_email';

export const isEmail = (value: string) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value.trim());

export function readLastEmail(): string {
  try {
    return localStorage.getItem(LAST_EMAIL_KEY) ?? '';
  } catch {
    return '';
  }
}

export function rememberEmail(email: string): void {
  try {
    localStorage.setItem(LAST_EMAIL_KEY, email.trim().toLowerCase());
  } catch {
    /* 只是下次少打几个字，存不了就算了 */
  }
}

function suggestions(value: string): string[] {
  const text = value.trim();
  const at = text.indexOf('@');
  if (!text) return [];
  if (at === -1) return DOMAINS;
  const tail = text.slice(at + 1);
  return at > 0 ? DOMAINS.filter((domain) => domain.startsWith(tail) && domain !== tail) : [];
}

export function AuthField({ children }: { children: ReactNode }) {
  return (
    <div className="mt-3.5 flex h-[52px] items-center rounded-[14px] border border-border bg-background pl-3.5 pr-1.5 transition-colors focus-within:border-primary/70">
      {children}
    </div>
  );
}

export const authInputClass =
  'h-full min-w-0 flex-1 border-0 bg-transparent text-base outline-none placeholder:text-muted-foreground/80';

/** 邮箱输入 + 常用域名补全（打完 @ 前面的部分点一下就行）。 */
export function EmailField({
  value,
  onChange,
  onEnter,
  autoFocus,
}: {
  value: string;
  onChange: (value: string) => void;
  onEnter?: () => void;
  autoFocus?: boolean;
}) {
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!autoFocus) return;
    const timer = window.setTimeout(() => input.current?.focus({ preventScroll: true }), 320);
    return () => window.clearTimeout(timer);
  }, [autoFocus]);
  const list = suggestions(value);
  return (
    <>
      <AuthField>
        <input
          ref={input}
          type="email"
          inputMode="email"
          autoComplete="email"
          maxLength={254}
          placeholder="邮箱"
          aria-label="邮箱"
          value={value}
          className={authInputClass}
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') onEnter?.();
          }}
        />
      </AuthField>
      {list.length ? (
        <div className="mt-2.5 flex gap-2 overflow-x-auto pb-0.5 [scrollbar-width:none]">
          {list.map((domain) => (
            <button
              key={domain}
              type="button"
              className="h-8 flex-none rounded-full border border-border bg-background px-3 text-[13px] text-foreground/85"
              onClick={() => {
                const text = value.trim();
                onChange(
                  `${text.includes('@') ? text.slice(0, text.indexOf('@')) : text}@${domain}`
                );
                input.current?.focus({ preventScroll: true });
              }}
            >
              @{domain}
            </button>
          ))}
        </div>
      ) : null}
    </>
  );
}
