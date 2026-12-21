import { createHash, randomBytes } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { callDbFunction, queryRestShapedRows } from '../../lib/db.js';
import { getDomainDb } from '../../lib/supabase.js';
import { ProductAuthError, type EmailUser, type GuestUser, type WebTelegramUser } from './types.js';
import { SESSION_TTL_SECONDS } from './settings.js';
import { currentOriginSurface } from '../../platform/observability/context.js';
import { observation } from '../../platform/observability/runtime.js';

export function digestSession(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

export async function authRpc<T>(name: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await getDomainDb('app_core')
    .rpc(name, args)
    .abortSignal(AbortSignal.timeout(5_000));
  if (error) throw new ProductAuthError(503, 'AUTH_DEPENDENCY_UNAVAILABLE', '认证服务暂时不可用');
  return data as T;
}

export interface EmailSubject {
  subject: string;
  credential_version: number;
  recovery_active: boolean;
}

export async function findProductEmail(email: string): Promise<EmailSubject | null> {
  const rows = await authRpc<EmailSubject[]>('find_product_email', { p_email: email });
  return rows[0] ?? null;
}

/**
 * 签发邮箱会话。带上当前浏览器的游客 Cookie 时，库里在同一事务里认领（新邮箱）或搬迁（已有账号）
 * 游客的对话并撤销游客会话；游客 Cookie 无效或已认领时按普通登录处理。
 */
export async function issueEmailSession(subject: string, version: number, guestCookie?: string) {
  const value = randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + SESSION_TTL_SECONDS * 1_000).toISOString();
  const rows = await authRpc<
    Array<{ user_id: string; created_at: string; guest_outcome?: 'claimed' | 'merged' | null }>
  >('issue_email_session', {
    p_subject: subject,
    p_version: version,
    p_digest: digestSession(value),
    p_expires_at: expiresAt,
    ...(guestCookie ? { p_guest_digest: digestSession(guestCookie) } : {}),
    p_origin_surface: currentOriginSurface('web'),
  });
  const row = rows[0];
  if (!row) throw new ProductAuthError(401, 'AUTH_CHANGED', '账号状态已变化，请重新登录');
  observation.emit('auth.session.issued', 'auth.product_session', {
    outcome: 'succeeded',
    method: 'email',
  });
  if (row.guest_outcome)
    observation.emit('auth.guest.claimed', 'auth.product_session', {
      outcome: 'succeeded',
      stage: row.guest_outcome === 'claimed' ? 'claim_new' : 'merge_existing',
    });
  return { value, expiresAt, userId: row.user_id };
}

/** 签发游客会话；当天游客名额满了返回 null。 */
export async function issueGuestSession(dailyCap: number) {
  const value = randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + SESSION_TTL_SECONDS * 1_000).toISOString();
  const rows = await authRpc<Array<{ user_id: string; created_at: string }>>(
    'issue_guest_session',
    {
      p_digest: digestSession(value),
      p_expires_at: expiresAt,
      p_daily_cap: dailyCap,
      p_origin_surface: currentOriginSurface('web'),
    }
  );
  const row = rows[0];
  if (!row) return null;
  return { value, expiresAt, userId: row.user_id, createdAt: row.created_at };
}

/**
 * Telegram Mini App 冷启以已验签的 initData 换取 30 天 HttpOnly 产品 Cookie，
 * 后续同站 GET 请求即可省去 X-Init-Data 与自定义头、降级为 CORS Simple Request。
 * 直连 Postgres 绕开 Cloudflare REST 往返，并在签发后立即预热 10s 本地缓存。
 */
export async function issueTelegramMiniappSession(telegramId: number, createdAt?: string) {
  const value = randomBytes(32).toString('base64url');
  const digest = digestSession(value);
  const expiresAt = new Date(Date.now() + SESSION_TTL_SECONDS * 1_000).toISOString();
  const { data: userId, error } = await callDbFunction<string>(
    Prisma.sql`app_core.issue_telegram_session(
      ${String(telegramId)}::text,
      ${digest}::text,
      ${expiresAt}::timestamptz,
      ${'telegram'}::text
    )`,
    AbortSignal.timeout(5_000)
  );
  if (error || typeof userId !== 'string' || !userId) {
    throw new ProductAuthError(503, 'AUTH_DEPENDENCY_UNAVAILABLE', '认证服务暂时不可用');
  }
  setSessionCache(digest, {
    businessUserId: userId,
    createdAt: createdAt ?? new Date().toISOString(),
    method: 'telegram',
    id: telegramId,
    first_name: '你',
  });
  observation.emit('auth.session.issued', 'auth.product_session', {
    outcome: 'succeeded',
    method: 'telegram',
  });
  return { value, expiresAt, userId };
}

type ProductSessionUser = EmailUser | WebTelegramUser | GuestUser;

const SESSION_CACHE_TTL_MS = 10_000;
const SESSION_CACHE_MAX_SIZE = 2_000;
const sessionCache = new Map<string, { expiresAt: number; user: ProductSessionUser }>();
const sessionInflight = new Map<string, Promise<ProductSessionUser | null>>();

function setSessionCache(digest: string, user: ProductSessionUser): void {
  if (sessionCache.size >= SESSION_CACHE_MAX_SIZE && !sessionCache.has(digest)) {
    const oldest = sessionCache.keys().next().value;
    if (oldest) sessionCache.delete(oldest);
  }
  sessionCache.set(digest, { expiresAt: Date.now() + SESSION_CACHE_TTL_MS, user });
}

export function clearProductSessionCache(): void {
  sessionCache.clear();
  sessionInflight.clear();
}

async function readProductSessionFromDb(digest: string): Promise<ProductSessionUser | null> {
  // 每个 Web/Android 鉴权请求热路径：直连 Postgres，避免经 Cloudflare REST 往返。
  let rows: Array<{
    user_id: string;
    subject: string | null;
    created_at: string;
    method?: string;
    tg_id?: string | null;
  }>;
  try {
    rows = await queryRestShapedRows(
      Prisma.sql`select * from app_core.read_product_session(${digest}::text)`,
      AbortSignal.timeout(5_000)
    );
  } catch {
    throw new ProductAuthError(503, 'AUTH_DEPENDENCY_UNAVAILABLE', '认证服务暂时不可用');
  }
  const row = rows[0];
  if (!row) return null;
  if (row.method === 'telegram') {
    const id = Number(row.tg_id);
    if (!Number.isSafeInteger(id) || id <= 0)
      throw new ProductAuthError(503, 'AUTH_DEPENDENCY_UNAVAILABLE', '账号暂时不可用');
    return {
      businessUserId: row.user_id,
      createdAt: row.created_at,
      method: 'telegram',
      id,
      first_name: '你',
    };
  }
  if (row.method === 'guest')
    return { businessUserId: row.user_id, createdAt: row.created_at, method: 'guest' };
  if (!row.subject) return null;
  return {
    businessUserId: row.user_id,
    createdAt: row.created_at,
    authSubject: row.subject,
    method: 'email',
  };
}

/**
 * Web/Android 单页常并发 4–6 路请求，全部走同一 Cookie 鉴权；
 * 10s 短 TTL 有界缓存 + single-flight 可将单页鉴权 DB 查询压至 1 次，保护 connection_limit=10 连接池。
 * 无效/空会话与异常绝不缓存，登出立即剔除本地缓存。
 */
export async function readProductSession(value: string): Promise<ProductSessionUser | null> {
  const digest = digestSession(value);
  const now = Date.now();
  const cached = sessionCache.get(digest);
  if (cached) {
    if (cached.expiresAt > now) return cached.user;
    sessionCache.delete(digest);
  }
  const running = sessionInflight.get(digest);
  if (running) return running;

  const promise = readProductSessionFromDb(digest)
    .then((user) => {
      if (user) setSessionCache(digest, user);
      return user;
    })
    .finally(() => {
      if (sessionInflight.get(digest) === promise) sessionInflight.delete(digest);
    });
  sessionInflight.set(digest, promise);
  return promise;
}

export async function revokeSession(value: string): Promise<void> {
  const digest = digestSession(value);
  sessionCache.delete(digest);
  sessionInflight.delete(digest);
  try {
    await authRpc('revoke_product_session', { p_digest: digest });
  } finally {
    sessionCache.delete(digest);
  }
}

/** 库里顺延不足一天、会话已失效或已到一年上限时返回 null（这些情况不写库）。 */
export async function renewProductSession(
  value: string,
  method: 'email' | 'telegram'
): Promise<string | null> {
  const nextExpiresAt = new Date(Date.now() + SESSION_TTL_SECONDS * 1_000).toISOString();
  const { data, error } = await callDbFunction<Date | string>(
    Prisma.sql`app_core.renew_product_session(${digestSession(value)}::text, ${nextExpiresAt}::timestamptz)`,
    AbortSignal.timeout(5_000)
  );
  if (error) throw new ProductAuthError(503, 'AUTH_DEPENDENCY_UNAVAILABLE', '认证服务暂时不可用');
  const expiresAt =
    data instanceof Date ? data.toISOString() : typeof data === 'string' ? data : null;
  if (!expiresAt) return null;
  observation.emit('auth.session.renewed', 'auth.product_session', {
    outcome: 'succeeded',
    method,
  });
  return expiresAt;
}
