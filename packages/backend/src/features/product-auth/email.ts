import type { EmailCredentials, EmailRecovery, EmailVerification } from '@miniapp/shared';
import { getProductAuthConfig } from '../../platform/runtime-config.js';
import { ProductAuthError } from './types.js';
import { emailProvider, providerCall } from './provider.js';
import { authRpc, findProductEmail, issueEmailSession } from './repository.js';
import { emailRedirectUrl } from './settings.js';

function reserved(email: string): boolean {
  return getProductAuthConfig().reservedEmails.some((value) => value.toLowerCase() === email);
}

function rejectCredentials(): never {
  throw new ProductAuthError(
    401,
    'INVALID_CREDENTIALS',
    '邮箱、密码或验证码不正确，或邮箱尚未验证'
  );
}

export async function registerEmail(input: EmailCredentials): Promise<void> {
  if (reserved(input.email)) return;
  emailRedirectUrl();
  const provider = emailProvider();
  const created = await providerCall('register', () =>
    provider.auth.admin.createUser({
      email: input.email,
      password: input.password,
      email_confirm: false,
      app_metadata: { product_realm: 'web' },
    })
  );
  if (created.error) {
    if (['email_exists', 'user_already_exists'].includes(created.error.code ?? '')) return;
    throw new ProductAuthError(503, 'AUTH_DEPENDENCY_UNAVAILABLE', '注册暂时不可用，请稍后重试');
  }
  await sendEmailCode(input.email, 'signup');
}

export async function sendEmailCode(email: string, type: 'signup' | 'recovery'): Promise<void> {
  if (reserved(email) || !(await findProductEmail(email))) return;
  const redirectTo = emailRedirectUrl();
  const provider = emailProvider();
  const result =
    type === 'signup'
      ? await providerCall(type, () =>
          provider.auth.resend({ type: 'signup', email, options: { emailRedirectTo: redirectTo } })
        )
      : await providerCall(type, () => provider.auth.resetPasswordForEmail(email, { redirectTo }));
  if (
    result.error &&
    (result.error.status === 429 ||
      ['over_email_send_rate_limit', 'over_request_rate_limit'].includes(result.error.code ?? ''))
  )
    throw new ProductAuthError(
      429,
      'RATE_LIMITED',
      result.error.code === 'over_email_send_rate_limit'
        ? '邮件发送额度已用尽，请稍后再试或联系支持'
        : '邮件发送过于频繁，请稍后再试'
    );
  if (result.error)
    throw new ProductAuthError(503, 'AUTH_EMAIL_UNAVAILABLE', '邮件发送暂时不可用，请稍后重试');
}

export async function verifyEmail(input: EmailVerification): Promise<void> {
  const expected = reserved(input.email) ? null : await findProductEmail(input.email);
  if (!expected) rejectCredentials();
  const result = await providerCall('verify', () =>
    emailProvider().auth.verifyOtp({ ...input, type: 'signup' })
  );
  if (result.error || result.data.user?.id !== expected.subject) rejectCredentials();
  // Verification alone never signs in or exposes the provider session to the browser.
}

export async function loginEmail(input: EmailCredentials) {
  const expected = reserved(input.email) ? null : await findProductEmail(input.email);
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
  const expected = reserved(input.email) ? null : await findProductEmail(input.email);
  if (!expected) rejectCredentials();
  const provider = emailProvider();
  const verified = await providerCall('recovery_verify', () =>
    provider.auth.verifyOtp({
      email: input.email,
      token: input.token,
      type: 'recovery',
    })
  );
  if (verified.error || verified.data.user?.id !== expected.subject) rejectCredentials();
  const version = await authRpc<number | null>('begin_email_recovery', {
    p_subject: expected.subject,
  });
  if (version === null)
    throw new ProductAuthError(409, 'RECOVERY_IN_PROGRESS', '密码恢复正在处理，请稍后再试');
  // Fence first and revoke old sessions. An unknown provider outcome leaves the account fenced.
  const changed = await providerCall('recovery_update', () =>
    provider.auth.admin.updateUserById(expected.subject, { password: input.password })
  );
  if (changed.error && ['weak_password', 'same_password'].includes(changed.error.code ?? '')) {
    await authRpc('finish_email_recovery', { p_subject: expected.subject, p_version: version });
    throw new ProductAuthError(
      400,
      'PASSWORD_REJECTED',
      '新密码未通过安全要求，请重新获取验证码并设置更强的密码'
    );
  }
  if (changed.error)
    throw new ProductAuthError(
      503,
      'RECOVERY_UNCONFIRMED',
      '密码更新未确认，请联系支持核实后恢复登录'
    );
  await authRpc('finish_email_recovery', { p_subject: expected.subject, p_version: version });
}
