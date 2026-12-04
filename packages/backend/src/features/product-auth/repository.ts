import { createHash, randomBytes } from 'node:crypto';
import { getDomainDb } from '../../lib/supabase.js';
import { ProductAuthError, type EmailUser, type WebTelegramUser } from './types.js';
import { SESSION_TTL_SECONDS } from './settings.js';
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

export async function issueEmailSession(subject: string, version: number) {
  const value = randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + SESSION_TTL_SECONDS * 1_000).toISOString();
  const rows = await authRpc<Array<{ user_id: string; created_at: string }>>(
    'issue_email_session',
    {
      p_subject: subject,
      p_version: version,
      p_digest: digestSession(value),
      p_expires_at: expiresAt,
    }
  );
  const row = rows[0];
  if (!row) throw new ProductAuthError(401, 'AUTH_CHANGED', '账号状态已变化，请重新登录');
  observation.emit('auth.session.issued', 'auth.product_session', {
    outcome: 'succeeded',
    method: 'email',
  });
  return { value, expiresAt, userId: row.user_id };
}

export async function readProductSession(
  value: string
): Promise<EmailUser | WebTelegramUser | null> {
  const rows = await authRpc<
    Array<{
      user_id: string;
      subject: string | null;
      created_at: string;
      method?: string;
      tg_id?: string | null;
    }>
  >('read_product_session', { p_digest: digestSession(value) });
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
  if (!row.subject) return null;
  return {
    businessUserId: row.user_id,
    createdAt: row.created_at,
    authSubject: row.subject,
    method: 'email',
  };
}

export async function revokeSession(value: string): Promise<void> {
  await authRpc('revoke_product_session', { p_digest: digestSession(value) });
}

/** 库里顺延不足一天、会话已失效或已到一年上限时返回 null（这些情况不写库）。 */
export async function renewProductSession(
  value: string,
  method: 'email' | 'telegram'
): Promise<string | null> {
  const expiresAt = await authRpc<string | null>('renew_product_session', {
    p_digest: digestSession(value),
    p_expires_at: new Date(Date.now() + SESSION_TTL_SECONDS * 1_000).toISOString(),
  });
  if (!expiresAt) return null;
  observation.emit('auth.session.renewed', 'auth.product_session', {
    outcome: 'succeeded',
    method,
  });
  return expiresAt;
}
