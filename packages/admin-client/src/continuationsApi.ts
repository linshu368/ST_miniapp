import type { SupabaseClient } from '@supabase/supabase-js';
import {
  AdminContinuationDataSchema,
  type AdminContinuation,
  type AdminSetContinuationStatusRequest,
} from '@miniapp/shared';
import { adminApiUrl, callAdminApi } from './adminHttp';

const TIMEOUT_MS = 15_000;
const path = (id: string) => `/api/admin/continuations/${encodeURIComponent(id)}`;

/** 看一张续章（含已撤回、已下架的）。 */
export async function fetchAdminContinuation(
  client: SupabaseClient,
  apiBaseUrl: string,
  id: string
): Promise<AdminContinuation> {
  const data = await callAdminApi(
    client,
    adminApiUrl(apiBaseUrl, path(id)),
    { method: 'GET', timeoutMs: TIMEOUT_MS },
    AdminContinuationDataSchema
  );
  return data.continuation;
}

/** 改状态；同一状态重复提交直接返回现状，可以安全重试。 */
export async function setAdminContinuationStatus(
  client: SupabaseClient,
  apiBaseUrl: string,
  id: string,
  status: AdminSetContinuationStatusRequest['status']
): Promise<AdminContinuation> {
  const data = await callAdminApi(
    client,
    adminApiUrl(apiBaseUrl, `${path(id)}/status`),
    { method: 'POST', body: { status }, timeoutMs: TIMEOUT_MS },
    AdminContinuationDataSchema
  );
  return data.continuation;
}
