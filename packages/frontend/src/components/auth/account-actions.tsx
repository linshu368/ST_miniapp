'use client';

import { useLogout } from '@/lib/api/auth';
import { useFeature } from '@/lib/policy/use-feature';
import { Button } from '@/components/ui/button';

export function AccountActions() {
  const logout = useLogout();
  const accountSwitch = useFeature('profile.account_switch');
  if (!accountSwitch.enabled) return null;
  return (
    <section className="mt-6 border-t border-border pt-5">
      <Button
        variant="outline"
        className="w-full"
        disabled={logout.isPending}
        onClick={() => {
          void logout
            .mutateAsync()
            .then(() => {
              try {
                localStorage.setItem('st_auth_changed', String(Date.now()));
              } catch {
                /* optional */
              }
              window.location.replace('/auth/login');
            })
            .catch(() => {});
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
