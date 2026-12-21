import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { deflateRawSync, inflateRawSync } from 'node:zlib';
import type { PaymentProductType, PaymentType } from '@miniapp/shared';

const TOKEN_PREFIX = 't1_';
const VERSION_BYTE = 1;
const IV_LENGTH = 12;
const AUTH_TAG_LENGTH = 16;
const MAX_TOKEN_LENGTH = 1_024;
const MAX_INFLATED_BYTES = 4_096;

export type BridgeReturnSurface = 'telegram' | 'web' | 'android';

export interface BridgeTicket {
  orderId: string;
  paymentType: PaymentType;
  payUrl: string;
  amountCents: number;
  expiresAt: number;
  createdAt?: number;
  returnSurface?: BridgeReturnSurface;
  productType?: PaymentProductType;
}

interface WireTicket {
  o: string;
  t: PaymentType;
  u: string;
  a: number;
  e: number;
  c?: number;
  s?: 't' | 'w' | 'a';
  p?: 'c' | 'v';
}

function encodeReturnSurface(surface: BridgeReturnSurface): NonNullable<WireTicket['s']> {
  if (surface === 'web') return 'w';
  if (surface === 'android') return 'a';
  return 't';
}

function encodeProductType(productType: PaymentProductType): NonNullable<WireTicket['p']> {
  return productType === 'vip' ? 'v' : 'c';
}

export function encodeBridgeTicket(ticket: BridgeTicket, secret: string): string | null {
  if (!secret) return null;
  try {
    const wire: WireTicket = {
      o: ticket.orderId,
      t: ticket.paymentType,
      u: ticket.payUrl,
      a: ticket.amountCents,
      e: ticket.expiresAt,
      ...(ticket.createdAt !== undefined && Number.isFinite(ticket.createdAt)
        ? { c: Math.round(ticket.createdAt) }
        : {}),
      ...(ticket.returnSurface ? { s: encodeReturnSurface(ticket.returnSurface) } : {}),
      ...(ticket.productType ? { p: encodeProductType(ticket.productType) } : {}),
    };
    const compressed = deflateRawSync(Buffer.from(JSON.stringify(wire), 'utf8'));
    const key = deriveKey(secret);
    const iv = randomBytes(IV_LENGTH);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    const encrypted = Buffer.concat([cipher.update(compressed), cipher.final()]);
    const tag = cipher.getAuthTag();
    const packed = Buffer.concat([Buffer.from([VERSION_BYTE]), iv, tag, encrypted]);
    const token = `${TOKEN_PREFIX}${packed.toString('base64url')}`;
    return token.length <= MAX_TOKEN_LENGTH ? token : null;
  } catch {
    return null;
  }
}

export function decodeBridgeTicket(
  token: string,
  secret: string,
  now: number = Date.now()
): BridgeTicket | null {
  if (!secret || !token.startsWith(TOKEN_PREFIX) || token.length > MAX_TOKEN_LENGTH) {
    return null;
  }
  const encoded = token.slice(TOKEN_PREFIX.length);
  if (!/^[A-Za-z0-9_-]+$/.test(encoded)) return null;

  try {
    const packed = Buffer.from(encoded, 'base64url');
    const minLen = 1 + IV_LENGTH + AUTH_TAG_LENGTH + 1;
    if (packed.length < minLen || packed[0] !== VERSION_BYTE) return null;

    const iv = packed.subarray(1, 1 + IV_LENGTH);
    const tag = packed.subarray(1 + IV_LENGTH, 1 + IV_LENGTH + AUTH_TAG_LENGTH);
    const ciphertext = packed.subarray(1 + IV_LENGTH + AUTH_TAG_LENGTH);

    const decipher = createDecipheriv('aes-256-gcm', deriveKey(secret), iv);
    decipher.setAuthTag(tag);
    const compressed = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    const inflated = inflateRawSync(compressed, { maxOutputLength: MAX_INFLATED_BYTES });
    const parsed = JSON.parse(inflated.toString('utf8')) as Partial<WireTicket>;

    if (
      typeof parsed.o !== 'string' ||
      !parsed.o ||
      (parsed.t !== 'alipay' && parsed.t !== 'wxpay') ||
      typeof parsed.u !== 'string' ||
      !parsed.u ||
      typeof parsed.a !== 'number' ||
      !Number.isFinite(parsed.a) ||
      typeof parsed.e !== 'number' ||
      !Number.isFinite(parsed.e) ||
      parsed.e <= now
    ) {
      return null;
    }

    const returnSurface: BridgeReturnSurface | undefined =
      parsed.s === 'w'
        ? 'web'
        : parsed.s === 'a'
          ? 'android'
          : parsed.s === 't'
            ? 'telegram'
            : undefined;
    const productType: PaymentProductType | undefined =
      parsed.p === 'v' ? 'vip' : parsed.p === 'c' ? 'credits' : undefined;
    const createdAt =
      typeof parsed.c === 'number' && Number.isFinite(parsed.c) ? parsed.c : undefined;
    return {
      orderId: parsed.o,
      paymentType: parsed.t,
      payUrl: parsed.u,
      amountCents: parsed.a,
      expiresAt: parsed.e,
      ...(createdAt !== undefined ? { createdAt } : {}),
      ...(returnSurface ? { returnSurface } : {}),
      ...(productType ? { productType } : {}),
    };
  } catch {
    return null;
  }
}

function deriveKey(secret: string): Buffer {
  return createHash('sha256').update(`payment-bridge-v1:${secret}`, 'utf8').digest();
}
