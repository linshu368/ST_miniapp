import type {
  EmailCredentials,
  EmailRecovery,
  EmailRegistration,
  EmailVerification,
} from '@miniapp/shared';
import { ProductAuthError } from './types.js';
import { emailProvider, providerCall } from './provider.js';
import { authRpc, findProductEmail, issueEmailSession } from './repository.js';
import { readEmailIdentity, requestEmailCode, reservedEmail } from './email-codes.js';

function rejectCredentials(): never {
  throw new ProductAuthError(
    401,
    'INVALID_CREDENTIALS',
    '邮箱、密码或验证码不正确，验证码可能已过期，请检查后重试'
  );
}

export async function registerEmail(input: EmailCredentials): Promise<void> {
  await requestEmailCode(input.email, 'signup', input.password);
}

export async function sendEmailCode(email: string, type: 'signup' | 'recovery'): Promise<void> {
  await requestEmailCode(email, type);
}

export async function verifyEmail(input: EmailVerification): Promise<void> {
  const expected = reservedEmail(input.email) ? null : await findProductEmail(input.email);
  if (!expected) rejectCredentials();
  const result = await providerCall('verify', () =>
    emailProvider().auth.verifyOtp({ ...input, type: 'signup' })
  );
  if (result.error || result.data.user?.id !== expected.subject) rejectCredentials();
  // Verification alone never signs in or exposes the provider session to the browser.
}

export async function completeEmailRegistration(input: EmailRegistration): Promise<void> {
  const expected = await readEmailIdentity(input.email);
  if (!expected || expected.confirmed || expected.recovery_active) rejectCredentials();
  const verified = await providerCall('register_verify', () =>
    emailProvider().auth.verifyOtp({ email: input.email, token: input.token, type: 'signup' })
  );
  const user = verified.data.user;
  if (
    verified.error ||
    user?.id !== expected.subject ||
    !user.email_confirmed_at ||
    user.app_metadata.product_realm !== 'web'
  )
    rejectCredentials();
  await changeVerifiedPassword(expected.subject, input.password, 'register');
}

export async function loginEmail(input: EmailCredentials) {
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
  return issueEmailSession(user.id, expected.credential_version);
}

export async function recoverEmail(input: EmailRecovery): Promise<void> {
  const expected = reservedEmail(input.email) ? null : await findProductEmail(input.email);
  if (!expected) rejectCredentials();
  const provider = emailProvider();
  const verified = await providerCall('recovery_verify', () =>
    provider.auth.verifyOtp({
      email: input.email,
      token: input.token,
      type: 'recovery',
    })
  );
  const user = verified.data.user;
  if (
    verified.error ||
    user?.id !== expected.subject ||
    !user.email_confirmed_at ||
    user.app_metadata.product_realm !== 'web'
  )
    rejectCredentials();
  await changeVerifiedPassword(expected.subject, input.password, 'recovery');
}

/** 先上围栏并撤销全部会话，再改密码，再收围栏；返回新的凭据版本（用于给本机重签会话）。 */
export async function changeVerifiedPassword(
  subject: string,
  password: string,
  stage: 'register' | 'recovery' | 'set'
): Promise<number> {
  const version = await authRpc<number | null>('begin_email_recovery', {
    p_subject: subject,
  }).catch(unconfirmedPassword);
  if (version === null)
    throw new ProductAuthError(409, 'RECOVERY_IN_PROGRESS', '密码恢复正在处理，请稍后再试');
  // Fence first and revoke old sessions. An unknown provider outcome leaves the account fenced.
  const changed = await providerCall(`${stage}_update`, () =>
    emailProvider().auth.admin.updateUserById(subject, { password })
  ).catch(unconfirmedPassword);
  if (changed.error && ['weak_password', 'same_password'].includes(changed.error.code ?? '')) {
    await authRpc('finish_email_recovery', { p_subject: subject, p_version: version }).catch(
      unconfirmedPassword
    );
    throw new ProductAuthError(
      400,
      'PASSWORD_REJECTED',
      stage === 'set'
        ? '这个密码太简单或和原来一样，换一个试试'
        : '密码未通过安全要求，请在找回密码页重新获取验证码并设置不同的强密码'
    );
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
