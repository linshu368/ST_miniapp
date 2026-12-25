import type { SupabaseClient } from '@supabase/supabase-js';
import type { ZodType, ZodTypeDef } from 'zod';
import { readAdminAccessToken } from './textPostprocessApi';

/** 运营后端接口（/api/admin/*）的统一调用：带登录凭证、超时、按契约校验返回。 */

export class AdminHttpError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string | null
  ) {
    super(message);
  }
}

export async function callAdminApi<T>(
  client: SupabaseClient,
  url: string,
  init: { method: 'GET' | 'POST' | 'PUT' | 'DELETE'; body?: unknown; timeoutMs: number },
  schema: ZodType<T, ZodTypeDef, unknown>
): Promise<T> {
  const token = await readAdminAccessToken(client);
  if (!token) throw new AdminHttpError('登录状态已失效，请重新登录当前环境', 401, null);
  let response: Response;
  try {
    response = await fetch(url, {
      method: init.method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(init.body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      signal: AbortSignal.timeout(init.timeoutMs),
    });
  } catch (error) {
    const timeout = error instanceof Error && error.name === 'TimeoutError';
    throw new AdminHttpError(
      timeout ? '等待超时，请稍后重试' : '暂时连不上后端，请稍后重试',
      0,
      timeout ? 'TIMEOUT' : 'NETWORK'
    );
  }
  if (response.status === 401)
    throw new AdminHttpError('登录状态已失效，请重新登录当前环境', 401, null);
  if (response.status === 403) throw new AdminHttpError('当前账号没有这个环境的权限', 403, null);
  const body = (await response.json().catch(() => null)) as {
    success?: boolean;
    data?: unknown;
    error?: { code?: string; message?: string };
  } | null;
  if (!response.ok || !body?.success) {
    throw new AdminHttpError(
      body?.error?.message ?? `请求失败（${response.status}）`,
      response.status,
      body?.error?.code ?? null
    );
  }
  const parsed = schema.safeParse(body.data);
  if (!parsed.success) throw new AdminHttpError('后端返回的结构不对，请确认后端已经更新', 0, null);
  return parsed.data;
}

export function adminApiUrl(apiBaseUrl: string, path: string): string {
  const root = apiBaseUrl.replace(/\/+$/, '');
  if (!root) throw new Error('后端地址未配置');
  return `${root}${path}`;
}
