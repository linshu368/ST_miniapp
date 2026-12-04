import { Suspense } from 'react';
import { EmailSigninScreen } from '@/components/auth/email-signin-screen';

export default function Page() {
  return (
    <Suspense fallback={<div role="status">正在加载…</div>}>
      <EmailSigninScreen route="/auth/verify-email" />
    </Suspense>
  );
}
