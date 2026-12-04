import type { EmailSignin } from '@miniapp/shared';
import { observation } from '../../platform/observability/runtime.js';
import { readEmailIdentity } from './email-codes.js';
import { changeVerifiedPassword } from './email.js';
import { emailProvider, providerCall } from './provider.js';
import { issueEmailSession } from './repository.js';
import { ProductAuthError } from './types.js';

function rejectCode(): never {
  throw new ProductAuthError(401, 'INVALID_CREDENTIALS', '验证码不正确或已过期，请重新输入');
}

/**
 * 邮箱 + 验证码直接登录。已确认的账号校验登录码；还没确认的（刚建号）校验注册码，
 * 校验通过即视为邮箱已确认，直接签发登录，不再要求设密码。
 */
export async function signInWithEmailCode(input: EmailSignin, guestCookie?: string) {
  const expected = await readEmailIdentity(input.email);
  if (!expected || expected.recovery_active) rejectCode();
  const verified = await providerCall('signin_verify', () =>
    emailProvider().auth.verifyOtp({
      email: input.email,
      token: input.token,
      type: expected.confirmed ? 'email' : 'signup',
    })
  );
  const user = verified.data.user;
  if (
    verified.error ||
    user?.id !== expected.subject ||
    !user.email_confirmed_at ||
    user.app_metadata.product_realm !== 'web'
  ) {
    observation.emit('auth.email.signin', 'auth.email', {
      outcome: 'rejected',
      stage: 'verify',
      error_code: 'INVALID_CREDENTIALS',
    });
    rejectCode();
  }
  const session = await issueEmailSession(user.id, expected.credential_version, guestCookie);
  observation.emit('auth.email.signin', 'auth.email', {
    outcome: 'succeeded',
    stage: expected.confirmed ? 'verify_existing' : 'verify_new',
  });
  return session;
}

/**
 * 已登录的邮箱账号设置/修改密码。改密码会撤销这个账号的全部登录（含本机），
 * 所以改完用新凭据版本给本机重签一次，其他设备需要重新登录。
 */
export async function setEmailPassword(subject: string, password: string) {
  try {
    const version = await changeVerifiedPassword(subject, password);
    const session = await issueEmailSession(subject, version);
    observation.emit('auth.email.password_set', 'auth.email', { outcome: 'succeeded' });
    return session;
  } catch (error) {
    observation.emit('auth.email.password_set', 'auth.email', {
      outcome: 'failed',
      error_code: error instanceof ProductAuthError ? error.code : 'UNKNOWN',
    });
    throw error;
  }
}
