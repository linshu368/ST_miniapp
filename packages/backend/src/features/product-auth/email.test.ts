import { beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({
  create: vi.fn(),
  resend: vi.fn(),
  reset: vi.fn(),
  verify: vi.fn(),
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
      admin: { createUser: mocks.create, updateUserById: mocks.update },
      resend: mocks.resend,
      resetPasswordForEmail: mocks.reset,
      verifyOtp: mocks.verify,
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
import { loginEmail, recoverEmail, registerEmail, sendEmailCode } from './email.js';

const input = { email: 'first@example.invalid', password: 'synthetic fixture password' };
const subject = { subject: 'synthetic-subject', credential_version: 2, recovery_active: false };
beforeEach(() => {
  vi.resetAllMocks();
  mocks.reserved = false;
  mocks.webOrigin = 'https://web.example.invalid';
  mocks.find.mockResolvedValue(subject);
  mocks.create.mockResolvedValue({ data: { user: { id: subject.subject } }, error: null });
  mocks.resend.mockResolvedValue({ error: null });
  mocks.reset.mockResolvedValue({ error: null });
  mocks.verify.mockResolvedValue({ data: { user: { id: subject.subject } }, error: null });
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
  it('creates only an unconfirmed server-marked product identity', async () => {
    await registerEmail(input);
    expect(mocks.create).toHaveBeenCalledWith({
      ...input,
      email_confirm: false,
      app_metadata: { product_realm: 'web' },
    });
    expect(mocks.resend).toHaveBeenCalledWith({
      type: 'signup',
      email: input.email,
      options: { emailRedirectTo: 'https://web.example.invalid/' },
    });
  });
  it('uses the configured Web root for both signup resends and password recovery', async () => {
    await sendEmailCode(input.email, 'signup');
    expect(mocks.resend).toHaveBeenCalledWith({
      type: 'signup',
      email: input.email,
      options: { emailRedirectTo: 'https://web.example.invalid/' },
    });
    await sendEmailCode(input.email, 'recovery');
    expect(mocks.reset).toHaveBeenCalledWith(input.email, {
      redirectTo: 'https://web.example.invalid/',
    });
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
      await expect(registerEmail(input)).rejects.toMatchObject({
        status: 503,
        code: 'AUTH_NOT_ENABLED',
      });
      await expect(sendEmailCode(input.email, 'signup')).rejects.toMatchObject({ status: 503 });
      await expect(sendEmailCode(input.email, 'recovery')).rejects.toMatchObject({ status: 503 });
      expect(mocks.create).not.toHaveBeenCalled();
      expect(mocks.resend).not.toHaveBeenCalled();
      expect(mocks.reset).not.toHaveBeenCalled();
    }
  );
  it('does not retry or fall back to the default address when the provider rejects a mail', async () => {
    mocks.resend.mockResolvedValueOnce({ error: { code: 'unexpected_failure' } });
    await expect(sendEmailCode(input.email, 'signup')).rejects.toMatchObject({
      status: 503,
      code: 'AUTH_EMAIL_UNAVAILABLE',
    });
    expect(mocks.resend).toHaveBeenCalledOnce();
    expect(mocks.reset).not.toHaveBeenCalled();
  });
  it.each(['signup', 'recovery'] as const)(
    'preserves upstream rate limiting for %s without exposing provider details or retrying',
    async (type) => {
      const send = type === 'signup' ? mocks.resend : mocks.reset;
      for (const error of [
        { status: 429 },
        { code: 'over_email_send_rate_limit' },
        { code: 'over_request_rate_limit' },
      ]) {
        send.mockClear();
        send.mockResolvedValueOnce({
          error: { ...error, message: 'synthetic private provider details' },
        });
        const result = sendEmailCode(input.email, type);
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
  it('does not create or send mail to a reserved Admin address', async () => {
    mocks.reserved = true;
    await registerEmail({ ...input, email: 'reserved@example.invalid' });
    expect(mocks.create).not.toHaveBeenCalled();
    expect(mocks.resend).not.toHaveBeenCalled();
  });
  it('does not relabel or send OTPs to an existing non-product identity', async () => {
    mocks.create.mockResolvedValueOnce({ error: { code: 'email_exists' } });
    await registerEmail(input);
    expect(mocks.resend).not.toHaveBeenCalled();
    mocks.find.mockResolvedValue(null);
    await sendEmailCode(input.email, 'recovery');
    expect(mocks.reset).not.toHaveBeenCalled();
  });
  it('signs in only the verified subject and carries its credential version into issuance', async () => {
    await loginEmail(input);
    expect(mocks.issue).toHaveBeenCalledWith(subject.subject, 2);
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
  it('does not verify a password while recovery is fenced', async () => {
    mocks.find.mockResolvedValueOnce({ ...subject, recovery_active: true });
    await expect(loginEmail(input)).rejects.toMatchObject({ status: 401 });
    expect(mocks.login).not.toHaveBeenCalled();
  });
  it('fences and revokes before changing a password, then confirms the exact recovery version', async () => {
    await recoverEmail({ ...input, token: '123456' });
    expect(mocks.rpc).toHaveBeenNthCalledWith(1, 'begin_email_recovery', {
      p_subject: subject.subject,
    });
    expect(mocks.rpc.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.update.mock.invocationCallOrder[0]!
    );
    expect(mocks.rpc).toHaveBeenLastCalledWith('finish_email_recovery', {
      p_subject: subject.subject,
      p_version: 3,
    });
  });
  it('retains the fence after an unknown provider outcome', async () => {
    mocks.update.mockRejectedValueOnce(new Error('synthetic network timeout'));
    await expect(recoverEmail({ ...input, token: '123456' })).rejects.toThrow();
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
  });
  it('releases only a definitively rejected weak-password attempt while keeping old sessions revoked', async () => {
    mocks.update.mockResolvedValueOnce({ error: { code: 'weak_password' } });
    await expect(recoverEmail({ ...input, token: '123456' })).rejects.toMatchObject({
      status: 400,
      code: 'PASSWORD_REJECTED',
    });
    expect(mocks.rpc).toHaveBeenLastCalledWith('finish_email_recovery', {
      p_subject: subject.subject,
      p_version: 3,
    });
  });
});
