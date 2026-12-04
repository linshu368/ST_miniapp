import type { EmailCredentials } from '@miniapp/shared';
import { ProductAuthError } from './types.js';
import { emailProvider, providerCall } from './provider.js';
import { authRpc, findProductEmail, issueEmailSession } from './repository.js';
import { reservedEmail } from './email-codes.js';

function rejectCredentials(): never {
  throw new ProductAuthError(401, 'INVALID_CREDENTIALS', '邮箱或密码不正确');
}

export async function loginEmail(input: EmailCredentials, guestCookie?: string) {
  const expected = reservedEmail(input.email) ? null : await findProductEmail(input.email);
  if (!expected || expected.recovery_active) rejectCredentials();
  const result = await providerCall('login', () => emailProvider().auth.signInWithPassword(input));
  const user = result.data.user;
  if (
    result.error ||
    !user ||
    user.id !== expected.subject ||
    !user.email_confirmed_at ||
    user.app_metadata.product_realm !== 'web'
  )
    rejectCredentials();
  return issueEmailSession(user.id, expected.credential_version, guestCookie);
}

/** 先上围栏并撤销全部会话，再改密码，再收围栏；返回新的凭据版本（用于给本机重签会话）。 */
export async function changeVerifiedPassword(subject: string, password: string): Promise<number> {
  const version = await authRpc<number | null>('begin_email_recovery', {
    p_subject: subject,
  }).catch(unconfirmedPassword);
  if (version === null)
    throw new ProductAuthError(409, 'RECOVERY_IN_PROGRESS', '密码恢复正在处理，请稍后再试');
  // Fence first and revoke old sessions. An unknown provider outcome leaves the account fenced.
  const changed = await providerCall('password_update', () =>
    emailProvider().auth.admin.updateUserById(subject, { password })
  ).catch(unconfirmedPassword);
  if (changed.error && ['weak_password', 'same_password'].includes(changed.error.code ?? '')) {
    await authRpc('finish_email_recovery', { p_subject: subject, p_version: version }).catch(
      unconfirmedPassword
    );
    throw new ProductAuthError(400, 'PASSWORD_REJECTED', '这个密码太简单或和原来一样，换一个试试');
  }
  if (changed.error) unconfirmedPassword();
  await authRpc('finish_email_recovery', { p_subject: subject, p_version: version }).catch(
    unconfirmedPassword
  );
  return version;
}

function unconfirmedPassword(): never {
  throw new ProductAuthError(
    503,
    'RECOVERY_UNCONFIRMED',
    '账号状态尚未确认，请联系支持核实后恢复登录'
  );
}
