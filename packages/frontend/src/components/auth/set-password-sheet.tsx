'use client';

import { useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { PRODUCT_PASSWORD_MIN, ProductPasswordSchema } from '@miniapp/shared';
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet';
import { ApiClientError } from '@/lib/api/client';
import { useSetEmailPassword } from '@/lib/api/auth';
import { AuthField, authInputClass } from './email-field';

/** 设置/修改密码：一个输入框 + 显示切换，不让人输两遍。规则只有至少 6 位、有字母有数字。 */
export function SetPasswordSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [done, setDone] = useState(false);
  const mutation = useSetEmailPassword();
  const valid = ProductPasswordSchema.safeParse(password).success;
  const error =
    mutation.error instanceof ApiClientError
      ? mutation.error.message
      : mutation.error
        ? '没设置成功，请稍后再试'
        : '';
  const close = () => {
    setPassword('');
    setDone(false);
    mutation.reset();
    onClose();
  };
  return (
    <Sheet open={open} onOpenChange={(next) => (next ? undefined : close())}>
      <SheetContent
        side="bottom"
        aria-describedby={undefined}
        className="rounded-t-3xl px-5 pb-[calc(26px+env(safe-area-inset-bottom))] pt-5"
        data-sentry-mask
      >
        <SheetTitle className="text-xl font-bold">{done ? '密码已设置' : '设置密码'}</SheetTitle>
        {done ? (
          <>
            <p className="mt-3 text-sm text-muted-foreground">
              下次可以用邮箱 + 密码登录，其他设备需要重新登录。
            </p>
            <button
              type="button"
              className="mt-5 h-[52px] w-full rounded-full bg-primary font-bold text-primary-foreground"
              onClick={close}
            >
              好的
            </button>
          </>
        ) : (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              if (valid && !mutation.isPending)
                void mutation.mutateAsync({ password }).then(
                  () => setDone(true),
                  () => undefined
                );
            }}
          >
            <AuthField>
              <input
                type={show ? 'text' : 'password'}
                autoComplete="new-password"
                maxLength={128}
                placeholder={`至少 ${PRODUCT_PASSWORD_MIN} 位，字母和数字都要有`}
                aria-label="新密码"
                value={password}
                className={authInputClass}
                onChange={(event) => setPassword(event.target.value)}
              />
              <button
                type="button"
                aria-label={show ? '隐藏密码' : '显示密码'}
                className="grid size-10 place-items-center text-muted-foreground"
                onClick={() => setShow((value) => !value)}
              >
                {show ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
              </button>
            </AuthField>
            <p role="alert" className="mt-2.5 min-h-[18px] text-[13px] text-destructive">
              {error}
            </p>
            <button
              type="submit"
              disabled={!valid || mutation.isPending}
              className="mt-1.5 h-[52px] w-full rounded-full bg-primary font-bold text-primary-foreground transition-opacity disabled:opacity-35"
            >
              {mutation.isPending ? '正在保存…' : '保存'}
            </button>
          </form>
        )}
      </SheetContent>
    </Sheet>
  );
}
