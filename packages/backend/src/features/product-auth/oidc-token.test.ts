import { generateKeyPairSync, sign } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
const mock = vi.hoisted(() => ({ fetch: vi.fn() }));
vi.mock('../../platform/observability/fetch.js', () => ({ clientFetch: () => mock.fetch }));
import { verifiedTelegramId } from './oidc-token.js';
import { digestSession } from './repository.js';

const pair = generateKeyPairSync('rsa', { modulusLength: 2048 });
const ecPair = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const edPair = generateKeyPairSync('ed25519');
const jwk = {
  ...pair.publicKey.export({ format: 'jwk' }),
  kid: 'fixture',
  alg: 'RS256',
  ext: true,
  key_ops: ['verify'],
};
const ecJwk = {
  ...ecPair.publicKey.export({ format: 'jwk' }),
  kid: 'fixture-es256',
  alg: 'ES256',
  use: 'sig',
};
const edJwk = {
  ...edPair.publicKey.export({ format: 'jwk' }),
  kid: 'fixture-eddsa',
  alg: 'EdDSA',
  use: 'sig',
};
const unsupportedSecp256k1Jwk = {
  alg: 'ES256K',
  kty: 'EC',
  crv: 'secp256k1',
  x: 'vsk5i5YJu8H_VPL7DWTgVGXBPrqgkyNmYvfgOrVut38',
  y: 'Mrg56tBhVeorHPXK1LbTX2jP7rEqOHIatM96HFzVMIU',
  kid: 'oidc-es256k-1',
  use: 'sig',
};
const nonce = 'synthetic-transaction-nonce';
function token(patch: Record<string, unknown> = {}, algorithm = 'RS256', kid = 'fixture') {
  const now = Math.floor(Date.now() / 1_000);
  const header = Buffer.from(JSON.stringify({ alg: algorithm, kid })).toString('base64url');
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
  const signingInput = Buffer.from(`${header}.${payload}`);
  const signature =
    algorithm === 'ES256'
      ? sign('SHA256', signingInput, { key: ecPair.privateKey, dsaEncoding: 'ieee-p1363' })
      : algorithm === 'EdDSA'
        ? sign(null, signingInput, edPair.privateKey)
        : sign('RSA-SHA256', signingInput, pair.privateKey);
  return `${header}.${payload}.${signature.toString('base64url')}`;
}
beforeEach(() => {
  mock.fetch.mockResolvedValue(
    new Response(JSON.stringify({ keys: [jwk, ecJwk, edJwk, unsupportedSecp256k1Jwk] }))
  );
});

describe('Telegram OIDC signature and identity boundary', () => {
  it('maps signed profile.id across RS256, ES256 and EdDSA while ignoring unsupported JWKS keys', async () => {
    expect(await verifiedTelegramId(token(), '123', digestSession(nonce))).toBe(1001);
    expect(
      await verifiedTelegramId(token({}, 'ES256', 'fixture-es256'), '123', digestSession(nonce))
    ).toBe(1001);
    expect(
      await verifiedTelegramId(token({}, 'EdDSA', 'fixture-eddsa'), '123', digestSession(nonce))
    ).toBe(1001);
  });
  it('accepts Telegram authorization-code id_token without nonce, numeric string id, and single-entry aud array', async () => {
    expect(await verifiedTelegramId(token({ nonce: undefined }), '123', digestSession(nonce))).toBe(
      1001
    );
    expect(await verifiedTelegramId(token({ id: '1001' }), '123', digestSession(nonce))).toBe(1001);
    expect(await verifiedTelegramId(token({ aud: ['123'] }), '123', digestSession(nonce))).toBe(
      1001
    );
  });
  it.each([
    [{ iss: 'https://attacker.example.invalid' }, 'INVALID_OIDC_CLAIMS'],
    [{ aud: '456' }, 'INVALID_OIDC_AUD'],
    [{ aud: ['123', '456'] }, 'INVALID_OIDC_CLAIMS'],
    [{ exp: 1 }, 'INVALID_OIDC_TIME'],
    [{ iat: 1 }, 'INVALID_OIDC_TIME'],
    [{ nonce: 'another-browser' }, 'INVALID_OIDC_NONCE'],
    [{ id: -1 }, 'INVALID_OIDC_CLAIMS'],
    [{ id: '01001' }, 'INVALID_OIDC_CLAIMS'],
    [{ id: '9007199254740993' }, 'INVALID_OIDC_CLAIMS'],
    [{ id: 'not-a-number' }, 'INVALID_OIDC_CLAIMS'],
    [{ id: undefined }, 'INVALID_OIDC_CLAIMS'],
  ])('rejects wrong signed claims %j with %s', async (claims, expectedCode) => {
    await expect(
      verifiedTelegramId(token(claims), '123', digestSession(nonce))
    ).rejects.toMatchObject({ code: expectedCode });
  });
  it('rejects algorithm substitution and a tampered signature', async () => {
    await expect(
      verifiedTelegramId(token({}, 'none'), '123', digestSession(nonce))
    ).rejects.toThrow();
    await expect(
      verifiedTelegramId(token({}, 'ES256', 'fixture'), '123', digestSession(nonce))
    ).rejects.toThrow();
    await expect(
      verifiedTelegramId(token({}, 'ES256K', 'oidc-es256k-1'), '123', digestSession(nonce))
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
