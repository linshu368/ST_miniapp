import { generateKeyPairSync, sign } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
const mock = vi.hoisted(() => ({ fetch: vi.fn() }));
vi.mock('../../platform/observability/fetch.js', () => ({ clientFetch: () => mock.fetch }));
import { verifiedTelegramId } from './oidc-token.js';
import { digestSession } from './repository.js';

const pair = generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = {
  ...pair.publicKey.export({ format: 'jwk' }),
  kid: 'fixture',
  alg: 'RS256',
  use: 'sig',
};
const nonce = 'synthetic-transaction-nonce';
function token(patch: Record<string, unknown> = {}, algorithm = 'RS256') {
  const now = Math.floor(Date.now() / 1_000);
  const header = Buffer.from(JSON.stringify({ alg: algorithm, kid: 'fixture' })).toString(
    'base64url'
  );
  const payload = Buffer.from(
    JSON.stringify({
      iss: 'https://oauth.telegram.org',
      aud: '123',
      sub: 'oidc-subject-is-not-tg-id',
      id: 1001,
      iat: now,
      exp: now + 300,
      nonce,
      ...patch,
    })
  ).toString('base64url');
  return `${header}.${payload}.${sign('RSA-SHA256', Buffer.from(`${header}.${payload}`), pair.privateKey).toString('base64url')}`;
}
beforeEach(() => {
  mock.fetch.mockResolvedValue(new Response(JSON.stringify({ keys: [jwk] })));
});

describe('Telegram OIDC signature and identity boundary', () => {
  it('maps signed profile.id, independently from sub', async () => {
    expect(await verifiedTelegramId(token(), '123', digestSession(nonce))).toBe(1001);
  });
  it.each([
    { iss: 'https://attacker.example.invalid' },
    { aud: '456' },
    { exp: 1 },
    { iat: 1 },
    { nonce: 'another-browser' },
    { id: -1 },
    { id: '1001' },
    { id: undefined },
  ])('rejects wrong signed claims %j', async (claims) => {
    await expect(verifiedTelegramId(token(claims), '123', digestSession(nonce))).rejects.toThrow();
  });
  it('rejects algorithm substitution and a tampered signature', async () => {
    await expect(
      verifiedTelegramId(token({}, 'none'), '123', digestSession(nonce))
    ).rejects.toThrow();
    const signed = token();
    const [head, payload, signature] = signed.split('.');
    const damaged = Buffer.from(signature!, 'base64url');
    damaged[0] = damaged[0]! ^ 1;
    await expect(
      verifiedTelegramId(
        `${head}.${payload}.${damaged.toString('base64url')}`,
        '123',
        digestSession(nonce)
      )
    ).rejects.toThrow();
  });
});
