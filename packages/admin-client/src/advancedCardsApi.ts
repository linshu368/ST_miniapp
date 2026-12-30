import type { SupabaseClient } from '@supabase/supabase-js';
import {
  AdminImportAdvancedCardDataSchema,
  type AdminImportAdvancedCardData,
  type AdminImportAdvancedCardRequest,
} from '@miniapp/shared';
import { adminApiUrl, callAdminApi } from './adminHttp';

/** 导入一张买来的大世界卡；同一份文件重复提交得到同一张卡，可以安全重试。 */
export async function importPurchasedCard(
  client: SupabaseClient,
  apiBaseUrl: string,
  body: AdminImportAdvancedCardRequest
): Promise<AdminImportAdvancedCardData> {
  return callAdminApi(
    client,
    adminApiUrl(apiBaseUrl, '/api/admin/advanced-cards/import'),
    // 要传一张大图、存原图和缩略图
    { method: 'POST', body, timeoutMs: 120_000 },
    AdminImportAdvancedCardDataSchema
  );
}
