import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({
  create: vi.fn(),
  get: vi.fn(),
  confirmed: false,
  resend: vi.fn(),
  reset: vi.fn(),
  verify: vi.fn(),
  otp: vi.fn(),
  login: vi.fn(),
  update: vi.fn(),
  find: vi.fn(),
  issue: vi.fn(),
  rpc: vi.fn(),
  reserved: false,
  webOrigin: 'https://web.example.invalid',
}));
vi.mock('../../platform/runtime-config.js', () => ({
  getProductAuthConfig: () => ({
    reservedEmails: mocks.reserved ? ['reserved@example.invalid'] : [],
    webOrigin: mocks.webOrigin,
    origins: ['https://web.example.invalid'],
  }),
}));
vi.mock('./provider.js', () => ({
  emailProvider: () => ({
    auth: {
      admin: { createUser: mocks.create, updateUserById: mocks.update, getUserById: mocks.get },
      resend: mocks.resend,
      resetPasswordForEmail: mocks.reset,
      verifyOtp: mocks.verify,
      signInWithOtp: mocks.otp,
      signInWithPassword: mocks.login,
    },
  }),
  providerCall: (_stage: string, run: () => Promise<unknown>) => run(),
}));
vi.mock('./repository.js', () => ({
  findProductEmail: mocks.find,
  issueEmailSession: mocks.issue,
  authRpc: mocks.rpc,
}));
import { loginEmail } from './email.js';

import { createEmailCodeCooldown, requestEmailCode } from './email-codes.js';
import { setEmailPassword, signInWithEmailCode } from './email-signin.js';
import { ProductAuthError } from './types.js';
let clock = Date.now();
afterEach(() => vi.useRealTimers());
const input = { email: 'first@example.invalid', password: 'synthetic fixture password' };
const subject = { subject: 'synthetic-subject', credential_version: 2, recovery_active: false };
beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers();
  vi.setSystemTime((clock += 600_000));
  mocks.confirmed = false;
  mocks.get.mockImplementation(async () => ({
    data: {
      user: {
        id: subject.subject,
        email_confirmed_at: mocks.confirmed ? 'now' : null,
        app_metadata: { product_realm: 'web' },
      },
    },
    error: null,
  }));
  mocks.reserved = false;
  mocks.webOrigin = 'https://web.example.invalid';
  mocks.find.mockResolvedValue(subject);
  mocks.create.mockResolvedValue({ data: { user: { id: subject.subject } }, error: null });
  mocks.resend.mockResolvedValue({ error: null });
  mocks.reset.mockResolvedValue({ error: null });
  mocks.otp.mockResolvedValue({ error: null });
  mocks.verify.mockResolvedValue({
    data: {
      user: {
        id: subject.subject,
        email_confirmed_at: 'now',
        app_metadata: { product_realm: 'web' },
      },
    },
    error: null,
  });
  mocks.login.mockResolvedValue({
    data: {
      user: {
        id: subject.subject,
        email_confirmed_at: '2026-11-29T00:00:00Z',
        app_metadata: { product_realm: 'web' },
      },
    },
    error: null,
  });
  mocks.update.mockResolvedValue({ error: null });
  mocks.rpc.mockResolvedValue(3);
});

describe('email provider and Admin boundary', () => {
  it('does not report an uncertain provider send as accepted or immediately send it again', async () => {
    mocks.resend.mockResolvedValueOnce({ error: { name: 'AuthRetryableFetchError', status: 0 } });
    await expect(requestEmailCode(input.email)).rejects.toMatchObject({
      code: 'AUTH_EMAIL_UNCONFIRMED',
    });
    await expect(requestEmailCode(input.email)).rejects.toMatchObject({ status: 429 });
    expect(mocks.resend).toHaveBeenCalledOnce();
  });
  it('serializes concurrent sends for the same address and permits a resend at 60s', async () => {
    const cooldown = createEmailCodeCooldown();
    let finish: (() => void) | undefined;
    const pending = cooldown(
      input.email,
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        })
    );
    await expect(cooldown(input.email, async () => {})).rejects.toMatchObject({ status: 429 });
    finish?.();
    await pending;
    vi.advanceTimersByTime(59_999);
    await expect(cooldown(input.email, async () => {})).rejects.toMatchObject({ status: 429 });
    vi.advanceTimersByTime(1);
    await expect(cooldown(input.email, async () => 'accepted')).resolves.toBe('accepted');
  });
  it('allows retry after a definite send failure but preserves cooldown on an unknown outcome', async () => {
    const cooldown = createEmailCodeCooldown();
    await expect(
      cooldown(input.email, async () => {
        throw new ProductAuthError(503, 'AUTH_EMAIL_UNAVAILABLE', 'rejected');
      })
    ).rejects.toThrow();
    await expect(
      cooldown(input.email, async () => {
        throw new ProductAuthError(503, 'AUTH_DEPENDENCY_UNAVAILABLE', 'unknown');
      })
    ).rejects.toThrow();
    await expect(cooldown(input.email, async () => {})).rejects.toMatchObject({ status: 429 });
  });
  it('creates only an unconfirmed server-marked product identity and sends to the configured Web root', async () => {
    mocks.find.mockResolvedValueOnce(null);
    await requestEmailCode(input.email);
    expect(mocks.create).toHaveBeenCalledWith({
      email: input.email,
      password: expect.any(String),
      email_confirm: false,
      app_metadata: { product_realm: 'web' },
    });
    expect(mocks.resend).toHaveBeenCalledWith({
      type: 'signup',
      email: input.email,
      options: { emailRedirectTo: 'https://web.example.invalid/' },
    });
    expect(mocks.update).not.toHaveBeenCalled();
  });
  it.each([
    '',
    'http://localhost:3000',
    'https://unlisted.example.invalid',
    'https://web.example.invalid/',
  ])(
    'rejects redirect configuration %s before creating an identity or sending mail',
    async (origin) => {
      mocks.webOrigin = origin;
      mocks.find.mockResolvedValue(null);
      await expect(requestEmailCode(input.email)).rejects.toMatchObject({
        status: 503,
        code: 'AUTH_NOT_ENABLED',
      });
      expect(mocks.create).not.toHaveBeenCalled();
      expect(mocks.resend).not.toHaveBeenCalled();
      expect(mocks.otp).not.toHaveBeenCalled();
    }
  );
  it.each(['signup', 'login'] as const)(
    'does not retry or fall back when the provider rejects a %s code mail',
    async (kind) => {
      mocks.confirmed = kind === 'login';
      const send = kind === 'signup' ? mocks.resend : mocks.otp;
      send.mockResolvedValueOnce({ error: { code: 'unexpected_failure' } });
      await expect(requestEmailCode(input.email)).rejects.toMatchObject({
        status: 503,
        code: 'AUTH_EMAIL_UNAVAILABLE',
      });
      expect(send).toHaveBeenCalledOnce();
    }
  );
  it.each(['signup', 'login'] as const)(
    'preserves upstream rate limiting for %s codes without exposing provider details or retrying',
    async (kind) => {
      mocks.confirmed = kind === 'login';
      const send = kind === 'signup' ? mocks.resend : mocks.otp;
      for (const error of [
        { status: 429 },
        { code: 'over_email_send_rate_limit' },
        { code: 'over_request_rate_limit' },
      ]) {
        vi.advanceTimersByTime(60_001);
        send.mockClear();
        send.mockResolvedValueOnce({
          error: { ...error, message: 'synthetic private provider details' },
        });
        const result = requestEmailCode(input.email);
        await expect(result).rejects.toMatchObject({ status: 429, code: 'RATE_LIMITED' });
        await expect(result).rejects.not.toThrow('synthetic private provider details');
        await expect(result).rejects.toThrow(
          'code' in error && error.code === 'over_email_send_rate_limit'
            ? '邮件发送额度已用尽'
            : '邮件发送过于频繁'
        );
        expect(send).toHaveBeenCalledOnce();
      }
    }
  );
  it('password login signs in only the verified subject and carries its credential version', async () => {
    await loginEmail(input);
    expect(mocks.issue).toHaveBeenCalledWith(subject.subject, 2, undefined);
    mocks.login.mockResolvedValueOnce({
      data: {
        user: {
          id: 'wrong-subject',
          email_confirmed_at: 'now',
          app_metadata: { product_realm: 'web' },
        },
      },
      error: null,
    });
    await expect(loginEmail(input)).rejects.toMatchObject({ status: 401 });
    expect(mocks.issue).toHaveBeenCalledTimes(1);
  });
  it('does not verify a password while a password change is fenced', async () => {
    mocks.find.mockResolvedValueOnce({ ...subject, recovery_active: true });
    await expect(loginEmail(input)).rejects.toMatchObject({ status: 401 });
    expect(mocks.login).not.toHaveBeenCalled();
  });
  it('retains the fence after an unknown provider outcome', async () => {
    mocks.update.mockRejectedValueOnce(new Error('synthetic network timeout'));
    await expect(setEmailPassword(subject.subject, input.password)).rejects.toMatchObject({
      code: 'RECOVERY_UNCONFIRMED',
    });
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
    expect(mocks.issue).not.toHaveBeenCalled();
  });
  it('reports an unconfirmed account state when the credential fence cannot be finalized', async () => {
    mocks.rpc
      .mockResolvedValueOnce(3)
      .mockRejectedValueOnce(new Error('synthetic database timeout'));
    await expect(setEmailPassword(subject.subject, input.password)).rejects.toMatchObject({
      code: 'RECOVERY_UNCONFIRMED',
    });
    expect(mocks.update).toHaveBeenCalledOnce();
    expect(mocks.rpc).toHaveBeenCalledTimes(2);
    expect(mocks.issue).not.toHaveBeenCalled();
  });
  it('releases only a definitively rejected weak password while keeping old sessions revoked', async () => {
    mocks.update.mockResolvedValueOnce({ error: { code: 'weak_password' } });
    await expect(setEmailPassword(subject.subject, input.password)).rejects.toMatchObject({
      status: 400,
      code: 'PASSWORD_REJECTED',
    });
    expect(mocks.rpc).toHaveBeenLastCalledWith('finish_email_recovery', {
      p_subject: subject.subject,
      p_version: 3,
    });
  });
});

describe('email code sign-in (one form for new and existing accounts)', () => {
  const email = 'first@example.invalid';
  const token = '123456';

  it('sends a login code to a confirmed account without creating anything', async () => {
    mocks.confirmed = true;
    await expect(requestEmailCode(email)).resolves.toMatchObject({ accepted: true });
    expect(mocks.otp).toHaveBeenCalledWith({
      email,
      options: { shouldCreateUser: false, emailRedirectTo: 'https://web.example.invalid/' },
    });
    expect(mocks.create).not.toHaveBeenCalled();
    expect(mocks.resend).not.toHaveBeenCalled();
  });
  it('creates an unconfirmed product identity with an unknown password and sends a signup code for a new email', async () => {
    mocks.find.mockResolvedValue(null);
    await requestEmailCode(email);
    const args = mocks.create.mock.calls[0]![0];
    expect(args).toMatchObject({
      email,
      email_confirm: false,
      app_metadata: { product_realm: 'web' },
    });
    expect(args.password.length).toBeGreaterThanOrEqual(32);
    expect(mocks.resend).toHaveBeenCalledWith(expect.objectContaining({ type: 'signup', email }));
    expect(mocks.otp).not.toHaveBeenCalled();
  });
  it('resends the signup code to an unconfirmed identity', async () => {
    await requestEmailCode(email);
    expect(mocks.resend).toHaveBeenCalledWith(expect.objectContaining({ type: 'signup', email }));
    expect(mocks.create).not.toHaveBeenCalled();
  });
  it.each([
    [
      'an account in recovery',
      () => mocks.find.mockResolvedValue({ ...subject, recovery_active: true }),
    ],
    [
      'a reserved address',
      () => {
        mocks.reserved = true;
        mocks.find.mockResolvedValue(null);
      },
    ],
    [
      'an existing non-product identity',
      () => {
        mocks.find.mockResolvedValue(null);
        mocks.create.mockResolvedValue({ data: null, error: { code: 'email_exists' } });
      },
    ],
  ])('answers accepted without sending mail for %s', async (_label, arrange) => {
    arrange();
    const target = mocks.reserved ? 'reserved@example.invalid' : email;
    await expect(requestEmailCode(target)).resolves.toMatchObject({ accepted: true });
    expect(mocks.otp).not.toHaveBeenCalled();
    expect(mocks.resend).not.toHaveBeenCalled();
  });
  it('verifies a login code for a confirmed account and issues a session at its credential version', async () => {
    mocks.confirmed = true;
    mocks.issue.mockResolvedValue({ value: 'v', expiresAt: 'later', userId: 'u' });
    await expect(signInWithEmailCode({ email, token })).resolves.toMatchObject({ userId: 'u' });
    expect(mocks.verify).toHaveBeenCalledWith({ email, token, type: 'email' });
    expect(mocks.issue).toHaveBeenCalledWith(
      subject.subject,
      subject.credential_version,
      undefined
    );
  });
  it('verifies a signup code for a new account and signs it in without a password step', async () => {
    mocks.issue.mockResolvedValue({ value: 'v', expiresAt: 'later', userId: 'u' });
    await signInWithEmailCode({ email, token });
    expect(mocks.verify).toHaveBeenCalledWith({ email, token, type: 'signup' });
    expect(mocks.update).not.toHaveBeenCalled();
    expect(mocks.issue).toHaveBeenCalledOnce();
  });
  it.each([
    [
      'a wrong or expired code',
      () =>
        mocks.verify.mockResolvedValue({ data: { user: null }, error: { code: 'otp_expired' } }),
    ],
    [
      'another subject',
      () =>
        mocks.verify.mockResolvedValue({
          data: {
            user: {
              id: 'other',
              email_confirmed_at: 'now',
              app_metadata: { product_realm: 'web' },
            },
          },
          error: null,
        }),
    ],
    ['an unknown email', () => mocks.find.mockResolvedValue(null)],
    [
      'an account in recovery',
      () => mocks.find.mockResolvedValue({ ...subject, recovery_active: true }),
    ],
  ])('rejects %s without issuing a session', async (_label, arrange) => {
    arrange();
    await expect(signInWithEmailCode({ email, token })).rejects.toMatchObject({
      status: 401,
      code: 'INVALID_CREDENTIALS',
    });
    expect(mocks.issue).not.toHaveBeenCalled();
  });
});

describe('setting a password from the app', () => {
  it('fences, changes the password, then re-issues this browser at the new credential version', async () => {
    mocks.rpc.mockResolvedValue(3);
    mocks.issue.mockResolvedValue({ value: 'v', expiresAt: 'later', userId: 'u' });
    await setEmailPassword(subject.subject, input.password);
    expect(mocks.rpc).toHaveBeenNthCalledWith(1, 'begin_email_recovery', {
      p_subject: subject.subject,
    });
    expect(mocks.update).toHaveBeenCalledWith(subject.subject, { password: input.password });
    expect(mocks.rpc).toHaveBeenNthCalledWith(2, 'finish_email_recovery', {
      p_subject: subject.subject,
      p_version: 3,
    });
    expect(mocks.issue).toHaveBeenCalledWith(subject.subject, 3);
  });
  it('explains a rejected password in app wording and does not issue a session', async () => {
    mocks.update.mockResolvedValueOnce({ error: { code: 'weak_password' } });
    await expect(setEmailPassword(subject.subject, input.password)).rejects.toMatchObject({
      code: 'PASSWORD_REJECTED',
      message: expect.stringContaining('换一个'),
    });
    expect(mocks.issue).not.toHaveBeenCalled();
  });
});
