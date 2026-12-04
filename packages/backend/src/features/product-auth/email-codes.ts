import { createHash, randomBytes } from 'node:crypto';
import { EMAIL_CODE_COOLDOWN_SECONDS, type EmailCodeAccepted } from '@miniapp/shared';
import { getProductAuthConfig } from '../../platform/runtime-config.js';
import { emailProvider, providerCall } from './provider.js';
import { findProductEmail } from './repository.js';
import { emailRedirectUrl } from './settings.js';
import { ProductAuthError } from './types.js';
import { observation } from '../../platform/observability/runtime.js';

export function reservedEmail(email: string): boolean {
  return getProductAuthConfig().reservedEmails.some((value) => value.toLowerCase() === email);
}

export function rejectEmailCode(): never {
  throw new ProductAuthError(
    400,
    'EMAIL_CODE_NOT_AVAILABLE',
    '当前邮箱无法获取验证码，请换一个邮箱'
  );
}

export async function readEmailIdentity(email: string) {
  if (reservedEmail(email)) return null;
  const expected = await findProductEmail(email);
  if (!expected) return null;
  const result = await providerCall('identity_read', () =>
    emailProvider().auth.admin.getUserById(expected.subject)
  );
  if (result.error)
    throw new ProductAuthError(503, 'AUTH_DEPENDENCY_UNAVAILABLE', '账号状态暂时无法确认');
  const user = result.data.user;
  if (!user || user.id !== expected.subject || user.app_metadata.product_realm !== 'web')
    return null;
  return { ...expected, confirmed: Boolean(user.email_confirmed_at) };
}

/** Never evict a live cooldown to admit a new address. Provider enforces it across replicas. */
export function createEmailCodeCooldown() {
  const deadlines = new Map<string, number>();
  return async <T>(email: string, send: () => Promise<T>): Promise<T> => {
    const now = Date.now();
    for (const [key, until] of deadlines) if (until <= now) deadlines.delete(key);
    const key = createHash('sha256').update(email).digest('hex');
    if (deadlines.has(key) || deadlines.size >= 5_000)
      throw new ProductAuthError(429, 'RATE_LIMITED', '请等待 60 秒后再获取验证码');
    deadlines.set(key, now + EMAIL_CODE_COOLDOWN_SECONDS * 1_000);
    try {
      return await send();
    } catch (error) {
      // An uncertain network result may already have sent mail. Do not immediately resend it.
      if (
        error instanceof ProductAuthError &&
        error.code !== 'AUTH_DEPENDENCY_UNAVAILABLE' &&
        error.code !== 'AUTH_EMAIL_UNCONFIRMED' &&
        error.status !== 429
      )
        deadlines.delete(key);
      throw error;
    }
  };
}

const withCooldown = createEmailCodeCooldown();

/** 新邮箱建一个未确认的产品账号（随机密码），之后发注册码；校验通过即确认并登录。 */
async function prepareRegistration(email: string) {
  if (reservedEmail(email)) rejectEmailCode();
  const result = await providerCall('register', () =>
    emailProvider().auth.admin.createUser({
      email,
      // 不让用户在注册时设密码：想要密码的，登录后在「我的」里设。
      password: `Aa1!${randomBytes(32).toString('base64url')}`,
      email_confirm: false,
      app_metadata: { product_realm: 'web' },
    })
  );
  if (result.error) {
    if (['email_exists', 'user_already_exists'].includes(result.error.code ?? ''))
      rejectEmailCode();
    throw new ProductAuthError(503, 'AUTH_DEPENDENCY_UNAVAILABLE', '注册暂时不可用，请稍后重试');
  }
}

type CodeDelivery = 'signup' | 'login';

/**
 * 决定这次发哪种码：已确认的账号发登录码，新邮箱 / 还没确认的发注册码。
 * 发不了的邮箱（保留、非产品账号、密码修改中）照常回"已受理"但不发信，不暴露邮箱状态。
 */
async function codeDelivery(email: string): Promise<CodeDelivery | null> {
  const existing = await readEmailIdentity(email);
  if (existing) return existing.recovery_active ? null : existing.confirmed ? 'login' : 'signup';
  try {
    await prepareRegistration(email);
    return 'signup';
  } catch (error) {
    if (error instanceof ProductAuthError && error.code === 'EMAIL_CODE_NOT_AVAILABLE') return null;
    throw error;
  }
}

export async function requestEmailCode(email: string): Promise<EmailCodeAccepted> {
  const redirectTo = emailRedirectUrl();
  const accepted: EmailCodeAccepted = {
    accepted: true,
    retryAfterSeconds: EMAIL_CODE_COOLDOWN_SECONDS,
  };
  return withCooldown(email, async () => {
    const delivery = await codeDelivery(email);
    if (!delivery) {
      observation.emit('auth.email.signin', 'auth.email', {
        outcome: 'rejected',
        stage: 'code_unavailable',
      });
      return accepted;
    }
    const provider = emailProvider();
    const result =
      delivery === 'signup'
        ? await providerCall('signin_code_signup', () =>
            provider.auth.resend({
              type: 'signup',
              email,
              options: { emailRedirectTo: redirectTo },
            })
          )
        : await providerCall('signin_code_login', () =>
            provider.auth.signInWithOtp({
              email,
              options: { shouldCreateUser: false, emailRedirectTo: redirectTo },
            })
          );
    if (result.error) {
      if (
        result.error.name === 'AuthRetryableFetchError' ||
        result.error.status === 0 ||
        (result.error.status !== undefined && result.error.status >= 500)
      )
        throw new ProductAuthError(
          503,
          'AUTH_EMAIL_UNCONFIRMED',
          '验证码发送未成功确认，请等待 60 秒后重试；如持续失败，请联系支持检查发件配置'
        );
      if (
        result.error.status === 429 ||
        ['over_email_send_rate_limit', 'over_request_rate_limit'].includes(result.error.code ?? '')
      )
        throw new ProductAuthError(
          429,
          'RATE_LIMITED',
          result.error.code === 'over_email_send_rate_limit'
            ? '邮件发送额度已用尽，请稍后再试或联系支持'
            : '邮件发送过于频繁，请稍后再试'
        );
      throw new ProductAuthError(
        503,
        'AUTH_EMAIL_UNAVAILABLE',
        '验证码邮件发送失败，请稍后重试；如持续失败，请联系支持检查发件配置'
      );
    }
    return accepted;
  });
}
