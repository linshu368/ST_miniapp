import { createHmac, timingSafeEqual } from 'node:crypto';
import type { PaymentProductType, PaymentType } from '@miniapp/shared';
import { config } from '../../platform/config.js';
import type { BridgeReturnSurface } from './payment-checkout-bridge-token.js';

/**
 * 回跳页埋点票据：回跳页没有中转页的加密票据，只能凭服务端签发的短期签名上报浏览器端埋点。
 * 内容不含敏感信息（回跳页 URL 本身就带订单号），所以只签名不加密；
 * 该票据只被 /api/payment/telemetry 接受，不能用于查单或状态接口。
 */
const TOKEN_PREFIX = 'r1_';
const SIGNATURE_LENGTH = 43;
const MAX_TOKEN_LENGTH = 512;
const RETURN_TELEMETRY_TTL_MS = 30 * 60 * 1_000;

export interface ReturnTelemetryTicket {
  orderId: string;
  paymentType: PaymentType;
  productType: PaymentProductType;
  returnSurface: BridgeReturnSurface;
  createdAt?: number;
  expiresAt: number;
}

interface WireTicket {
  o: string;
  t: PaymentType;
  p: 'c' | 'v';
  s: 't' | 'w' | 'a';
  c?: number;
  e: number;
}

/** 与中转页票据同源的密钥；签名 key 另加前缀派生，两类票据不能互用。 */
export function returnTelemetrySecret(): string {
  return config.payment.bridge.secret || config.payment.epay.appKey;
}

export function issueReturnTelemetryToken(
  input: Omit<ReturnTelemetryTicket, 'expiresAt'>,
  secret: string,
  now: number = Date.now()
): string | null {
  if (!secret) return null;
  const wire: WireTicket = {
    o: input.orderId,
    t: input.paymentType,
    p: input.productType === 'vip' ? 'v' : 'c',
    s: input.returnSurface === 'web' ? 'w' : input.returnSurface === 'android' ? 'a' : 't',
    ...(input.createdAt !== undefined && Number.isFinite(input.createdAt)
      ? { c: Math.round(input.createdAt) }
      : {}),
    e: now + RETURN_TELEMETRY_TTL_MS,
  };
  const body = Buffer.from(JSON.stringify(wire), 'utf8').toString('base64url');
  const token = `${TOKEN_PREFIX}${body}${sign(body, secret)}`;
  return token.length <= MAX_TOKEN_LENGTH ? token : null;
}

export function isReturnTelemetryToken(token: string): boolean {
  return token.startsWith(TOKEN_PREFIX);
}

export function decodeReturnTelemetryToken(
  token: string,
  secret: string,
  now: number = Date.now()
): ReturnTelemetryTicket | null {
  if (!secret || !token.startsWith(TOKEN_PREFIX) || token.length > MAX_TOKEN_LENGTH) return null;
  const payload = token.slice(TOKEN_PREFIX.length);
  if (payload.length <= SIGNATURE_LENGTH || !/^[A-Za-z0-9_-]+$/.test(payload)) return null;
  const body = payload.slice(0, -SIGNATURE_LENGTH);
  const signature = Buffer.from(payload.slice(-SIGNATURE_LENGTH), 'utf8');
  const expected = Buffer.from(sign(body, secret), 'utf8');
  if (signature.length !== expected.length || !timingSafeEqual(signature, expected)) return null;

  try {
    const wire = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as Partial<WireTicket>;
    if (
      typeof wire.o !== 'string' ||
      !wire.o ||
      (wire.t !== 'alipay' && wire.t !== 'wxpay') ||
      (wire.p !== 'c' && wire.p !== 'v') ||
      (wire.s !== 't' && wire.s !== 'w' && wire.s !== 'a') ||
      typeof wire.e !== 'number' ||
      !Number.isFinite(wire.e) ||
      wire.e <= now
    ) {
      return null;
    }
    return {
      orderId: wire.o,
      paymentType: wire.t,
      productType: wire.p === 'v' ? 'vip' : 'credits',
      returnSurface: wire.s === 'w' ? 'web' : wire.s === 'a' ? 'android' : 'telegram',
      ...(typeof wire.c === 'number' && Number.isFinite(wire.c) ? { createdAt: wire.c } : {}),
      expiresAt: wire.e,
    };
  } catch {
    return null;
  }
}

function sign(body: string, secret: string): string {
  return createHmac('sha256', `payment-return-telemetry-v1:${secret}`)
    .update(body, 'utf8')
    .digest('base64url');
}
