import { createPublicKey, verify, type JsonWebKey } from 'node:crypto';
import { z } from 'zod';
import { clientFetch } from '../../platform/observability/fetch.js';
import { digestSession } from './repository.js';
import { ProductAuthError } from './types.js';

const fetch = clientFetch('auth.oidc.keys', 'telegram');
const Header = z.object({
  alg: z.enum(['RS256', 'ES256', 'EdDSA']),
  kid: z.string().min(1).max(128),
});
const TelegramIdClaim = z.union([
  z.number().int().positive().safe(),
  z
    .string()
    .regex(/^[1-9]\d{0,15}$/)
    .transform((value) => Number(value))
    .refine((value) => Number.isSafeInteger(value) && value > 0),
]);
const AudienceClaim = z.union([z.string().min(1), z.array(z.string().min(1)).length(1)]);
const Claims = z.object({
  iss: z.literal('https://oauth.telegram.org'),
  aud: AudienceClaim,
  sub: z.string().min(1),
  iat: z.number().int(),
  exp: z.number().int(),
  // Telegram OIDC 授权码模式（oauth.telegram.org/auth -> /token）不会在 id_token 中回显 nonce，
  // 事务防重放由 PKCE S256 + 单次 state + __Host-st_oidc Cookie 承担；若上游回显 nonce 则严格比对。
  nonce: z.string().min(1).max(256).optional(),
  id: TelegramIdClaim,
});
const RsaKey = z.object({
  kid: z.string().min(1).max(128),
  kty: z.literal('RSA'),
  n: z.string().min(1),
  e: z.string().min(1),
  alg: z.literal('RS256').optional(),
  use: z.literal('sig').optional(),
});
const EcP256Key = z.object({
  kid: z.string().min(1).max(128),
  kty: z.literal('EC'),
  crv: z.literal('P-256'),
  x: z.string().min(1),
  y: z.string().min(1),
  alg: z.literal('ES256').optional(),
  use: z.literal('sig').optional(),
});
const Ed25519Key = z.object({
  kid: z.string().min(1).max(128),
  kty: z.literal('OKP'),
  crv: z.literal('Ed25519'),
  x: z.string().min(1),
  alg: z.literal('EdDSA').optional(),
  use: z.literal('sig').optional(),
});
const SupportedKey = z.union([RsaKey, EcP256Key, Ed25519Key]);
type VerifiedKey = z.infer<typeof SupportedKey>;
const RawKeys = z.object({ keys: z.array(z.unknown()).min(1).max(20) });
let cached: { keys: VerifiedKey[]; until: number } | undefined;
let inflight: Promise<VerifiedKey[]> | undefined;

function extractSupportedKeys(raw: unknown): VerifiedKey[] {
  // Telegram JWKS 同时发布 RSA / EC(P-256) / OKP(Ed25519) 与 secp256k1(ES256K) 等多种密钥，
  // 需按单个 JWK 过滤，跳过未支持曲线，避免整份 JWKS 解析失败。
  const { keys } = RawKeys.parse(raw);
  const supported: VerifiedKey[] = [];
  for (const candidate of keys) {
    const parsed = SupportedKey.safeParse(candidate);
    if (parsed.success) supported.push(parsed.data);
  }
  if (supported.length === 0) throw new Error('OIDC keys unavailable');
  return supported;
}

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
    const keys = extractSupportedKeys(JSON.parse(text));
    cached = { keys, until: Date.now() + 5 * 60_000 };
    return keys;
  })();
  try {
    return await inflight;
  } finally {
    inflight = undefined;
  }
}

function verifySignature(
  alg: z.infer<typeof Header>['alg'],
  key: VerifiedKey,
  signingInput: Buffer,
  signature: Buffer
): boolean {
  if (alg === 'RS256') {
    if (key.kty !== 'RSA') return false;
    return verify(
      'RSA-SHA256',
      signingInput,
      createPublicKey({ key: key as JsonWebKey, format: 'jwk' }),
      signature
    );
  }
  if (alg === 'ES256') {
    if (key.kty !== 'EC' || key.crv !== 'P-256') return false;
    return verify(
      'SHA256',
      signingInput,
      {
        key: createPublicKey({ key: key as JsonWebKey, format: 'jwk' }),
        dsaEncoding: 'ieee-p1363',
      },
      signature
    );
  }
  if (key.kty !== 'OKP' || key.crv !== 'Ed25519') return false;
  return verify(
    null,
    signingInput,
    createPublicKey({ key: key as JsonWebKey, format: 'jwk' }),
    signature
  );
}

function decodeJwtJson(segment: string, code: string): unknown {
  try {
    return JSON.parse(Buffer.from(segment, 'base64url').toString('utf8')) as unknown;
  } catch {
    throw new ProductAuthError(401, code, 'Telegram 登录验证失败');
  }
}

function audienceMatches(aud: z.infer<typeof AudienceClaim>, clientId: string): boolean {
  return Array.isArray(aud) ? aud[0] === clientId : aud === clientId;
}

export async function verifiedTelegramId(
  token: string,
  clientId: string,
  nonceDigest: string
): Promise<number> {
  if (token.length > 16_384)
    throw new ProductAuthError(401, 'INVALID_OIDC_TOKEN_FORMAT', 'Telegram 登录验证失败');
  const pieces = token.split('.');
  if (pieces.length !== 3 || pieces.some((piece) => !/^[A-Za-z0-9_-]+$/.test(piece)))
    throw new ProductAuthError(401, 'INVALID_OIDC_TOKEN_FORMAT', 'Telegram 登录验证失败');
  const headerParsed = Header.safeParse(decodeJwtJson(pieces[0]!, 'INVALID_OIDC_HEADER'));
  if (!headerParsed.success)
    throw new ProductAuthError(401, 'INVALID_OIDC_HEADER', 'Telegram 登录验证失败');
  const header = headerParsed.data;
  const key = (await loadKeys()).find(
    (candidate) =>
      candidate.kid === header.kid && (candidate.alg === undefined || candidate.alg === header.alg)
  );
  if (!key) throw new ProductAuthError(401, 'INVALID_OIDC_KEY', 'Telegram 登录验证失败');
  if (
    !verifySignature(
      header.alg,
      key,
      Buffer.from(`${pieces[0]}.${pieces[1]}`),
      Buffer.from(pieces[2]!, 'base64url')
    )
  )
    throw new ProductAuthError(401, 'INVALID_OIDC_SIGNATURE', 'Telegram 登录验证失败');
  const claimsParsed = Claims.safeParse(decodeJwtJson(pieces[1]!, 'INVALID_OIDC_CLAIMS'));
  if (!claimsParsed.success)
    throw new ProductAuthError(401, 'INVALID_OIDC_CLAIMS', 'Telegram 登录验证失败');
  const claims = claimsParsed.data;
  if (!audienceMatches(claims.aud, clientId))
    throw new ProductAuthError(401, 'INVALID_OIDC_AUD', 'Telegram 登录验证失败');
  const now = Math.floor(Date.now() / 1_000);
  if (
    claims.exp <= now ||
    claims.iat > now + 30 ||
    claims.iat < now - 10 * 60 ||
    claims.exp <= claims.iat
  )
    throw new ProductAuthError(401, 'INVALID_OIDC_TIME', 'Telegram 登录已过期，请重试');
  if (claims.nonce !== undefined && digestSession(claims.nonce) !== nonceDigest)
    throw new ProductAuthError(401, 'INVALID_OIDC_NONCE', 'Telegram 登录已过期，请重试');
  // sub is an OIDC subject. Only signed profile.id is the Bot/Mini App Telegram ID.
  return claims.id;
}
