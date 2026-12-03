import { createPublicKey, verify, type JsonWebKey } from 'node:crypto';
import { z } from 'zod';
import { clientFetch } from '../../platform/observability/fetch.js';
import { digestSession } from './repository.js';
import { ProductAuthError } from './types.js';

const fetch = clientFetch('auth.oidc.keys', 'telegram');
const Header = z.object({ alg: z.literal('RS256'), kid: z.string().min(1).max(128) });
const Claims = z.object({
  iss: z.literal('https://oauth.telegram.org'),
  aud: z.string(),
  sub: z.string().min(1),
  iat: z.number().int(),
  exp: z.number().int(),
  nonce: z.string().min(1).max(256),
  id: z.number().int().positive().safe(),
});
const Key = z.object({
  kid: z.string().max(128),
  kty: z.literal('RSA'),
  n: z.string(),
  e: z.string(),
  alg: z.literal('RS256').optional(),
  use: z.literal('sig').optional(),
});
const Keys = z.object({ keys: z.array(Key).min(1).max(20) });
let cached: { keys: z.infer<typeof Keys>['keys']; until: number } | undefined;
let inflight: Promise<z.infer<typeof Keys>['keys']> | undefined;

async function loadKeys() {
  if (cached && cached.until > Date.now()) return cached.keys;
  if (inflight) return inflight;
  inflight = (async () => {
    const response = await fetch('https://oauth.telegram.org/.well-known/jwks.json', {
      signal: AbortSignal.timeout(5_000),
      redirect: 'error',
    });
    if (!response.ok) throw new Error('OIDC keys unavailable');
    const text = await response.text();
    if (text.length > 65_536) throw new Error('OIDC keys exceed budget');
    const parsed = Keys.parse(JSON.parse(text));
    cached = { keys: parsed.keys, until: Date.now() + 5 * 60_000 };
    return parsed.keys;
  })();
  try {
    return await inflight;
  } finally {
    inflight = undefined;
  }
}

export async function verifiedTelegramId(
  token: string,
  clientId: string,
  nonceDigest: string
): Promise<number> {
  if (token.length > 16_384)
    throw new ProductAuthError(401, 'INVALID_OIDC', 'Telegram 登录验证失败');
  const pieces = token.split('.');
  if (pieces.length !== 3 || pieces.some((piece) => !/^[A-Za-z0-9_-]+$/.test(piece)))
    throw new ProductAuthError(401, 'INVALID_OIDC', 'Telegram 登录验证失败');
  const header = Header.parse(JSON.parse(Buffer.from(pieces[0]!, 'base64url').toString('utf8')));
  const key = (await loadKeys()).find((candidate) => candidate.kid === header.kid);
  if (
    !key ||
    !verify(
      'RSA-SHA256',
      Buffer.from(`${pieces[0]}.${pieces[1]}`),
      createPublicKey({ key: key as JsonWebKey, format: 'jwk' }),
      Buffer.from(pieces[2]!, 'base64url')
    )
  )
    throw new ProductAuthError(401, 'INVALID_OIDC', 'Telegram 登录验证失败');
  const claims = Claims.parse(JSON.parse(Buffer.from(pieces[1]!, 'base64url').toString('utf8')));
  const now = Math.floor(Date.now() / 1_000);
  if (
    claims.aud !== clientId ||
    claims.exp <= now ||
    claims.iat > now + 30 ||
    claims.iat < now - 10 * 60 ||
    claims.exp <= claims.iat ||
    digestSession(claims.nonce) !== nonceDigest
  )
    throw new ProductAuthError(401, 'INVALID_OIDC', 'Telegram 登录已过期，请重试');
  // sub is an OIDC subject. Only signed profile.id is the Bot/Mini App Telegram ID.
  return claims.id;
}
