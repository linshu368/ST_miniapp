import type { SupabaseClient } from '@supabase/supabase-js';
import {
  AdminCharacterStatusBarDataSchema,
  AdminSetStatusBarDataSchema,
  AdminStatusBarGenerateDataSchema,
  AdminStatusBarTopDataSchema,
  type AdminCharacterStatusBarData,
  type AdminSetStatusBarData,
  type AdminStatusBarGenerateData,
  type AdminStatusBarTopCard,
  type StatusBarTemplate,
} from '@miniapp/shared';
import { adminApiUrl, callAdminApi } from './adminHttp';

/**
 * 运营给存量卡设定状态栏：收藏量头部卡、读卡上现有的、生成（不落库）、写入。CLI 用。
 * 生成要读长卡资料再调模型（不合格还会重试一次），超时放宽到 200 秒。
 */

const READ_TIMEOUT_MS = 15_000;
const GENERATE_TIMEOUT_MS = 200_000;

const characterPath = (characterId: string) =>
  `/api/admin/characters/${encodeURIComponent(characterId)}/status-bar`;

/** 收藏量从高到低的卡（不含已删除、测试卡）。 */
export async function fetchTopFavoritedCards(
  client: SupabaseClient,
  apiBaseUrl: string,
  limit: number
): Promise<AdminStatusBarTopCard[]> {
  const data = await callAdminApi(
    client,
    adminApiUrl(apiBaseUrl, `/api/admin/status-bar/top-favorited?limit=${limit}`),
    { method: 'GET', timeoutMs: READ_TIMEOUT_MS },
    AdminStatusBarTopDataSchema
  );
  return data.cards;
}

export function fetchCharacterStatusBar(
  client: SupabaseClient,
  apiBaseUrl: string,
  characterId: string
): Promise<AdminCharacterStatusBarData> {
  return callAdminApi(
    client,
    adminApiUrl(apiBaseUrl, characterPath(characterId)),
    { method: 'GET', timeoutMs: READ_TIMEOUT_MS },
    AdminCharacterStatusBarDataSchema
  );
}

/** 只生成、不保存。 */
export function generateCharacterStatusBar(
  client: SupabaseClient,
  apiBaseUrl: string,
  characterId: string,
  model?: string
): Promise<AdminStatusBarGenerateData> {
  return callAdminApi(
    client,
    adminApiUrl(apiBaseUrl, `${characterPath(characterId)}/generate`),
    { method: 'POST', body: model ? { model } : {}, timeoutMs: GENERATE_TIMEOUT_MS },
    AdminStatusBarGenerateDataSchema
  );
}

/** template = null 清空。 */
export function setCharacterStatusBar(
  client: SupabaseClient,
  apiBaseUrl: string,
  characterId: string,
  template: StatusBarTemplate | null
): Promise<AdminSetStatusBarData> {
  return callAdminApi(
    client,
    adminApiUrl(apiBaseUrl, characterPath(characterId)),
    { method: 'PUT', body: { template }, timeoutMs: READ_TIMEOUT_MS },
    AdminSetStatusBarDataSchema
  );
}
