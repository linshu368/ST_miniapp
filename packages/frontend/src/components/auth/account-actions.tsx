'use client';

import { useState } from 'react';
import { useLogout } from '@/lib/api/auth';
import { useFeature } from '@/lib/policy/use-feature';
import { useProductAuth } from '@/lib/auth/session';
import { Button } from '@/components/ui/button';
import { startAction } from '@/lib/perf/action-tracker';
import { SetPasswordSheet } from './set-password-sheet';

export function AccountActions() {
  const logout = useLogout();
  const accountSwitch = useFeature('profile.account_switch');
  const session = useProductAuth((state) => state.session);
  const [passwordOpen, setPasswordOpen] = useState(false);
  // 游客临时身份不是账号：不给退出/设密码。
  if (!accountSwitch.enabled || !session || session.method === 'guest') return null;
  return (
    <section className="mt-6 space-y-3 border-t border-border pt-5">
      {session.method === 'email' ? (
        <>
          <Button variant="outline" className="w-full" onClick={() => setPasswordOpen(true)}>
            设置密码
          </Button>
          <SetPasswordSheet open={passwordOpen} onClose={() => setPasswordOpen(false)} />
        </>
      ) : null}
      <Button
        variant="outline"
        className="w-full"
        disabled={logout.isPending}
        onClick={() => {
          const action = startAction('account_switch', { route: '/profile' });
          void logout
            .mutateAsync()
            .then(() => {
              action.feedback();
              try {
                localStorage.setItem('st_auth_changed', String(Date.now()));
              } catch {
                /* optional */
              }
              // 退出后留在「我的」，变成游客版，想再登录就在这里点。
              window.location.replace('/profile');
            })
            .catch(() => {
              action.fail();
            });
        }}
      >
        {logout.isPending ? '正在退出…' : '退出登录 / 切换账号'}
      </Button>
      {logout.isError ? (
        <p role="alert" className="mt-2 text-sm text-destructive">
          退出未确认，请重试。
        </p>
      ) : null}
    </section>
  );
}
