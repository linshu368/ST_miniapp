import { Suspense } from 'react';
import { EmailAuthScreen } from '@/components/auth/email-auth-screen';

export default function Page() {
  return (
    <Suspense fallback={<div role="status">?????</div>}>
      <EmailAuthScreen mode="verify-email" />
    </Suspense>
  );
}
