import type { UsageTimeReport } from '@miniapp/shared';
import { getDomainDb, type DomainDb } from '../../lib/supabase.js';

/** 非关键观测写入：超时短、不重试（累加不是幂等的，超时后重发会重复计数）。 */
const RECORD_TIMEOUT_MS = 3_000;

/** 前台有效使用时长（ops.usage_time_observations），经 app_core.record_usage_time 按 2 小时格累加。 */
export class UsageTimeRepository {
  constructor(private readonly db: DomainDb = getDomainDb('app_core')) {}

  async record(userId: string, items: UsageTimeReport['items']): Promise<void> {
    const { error } = await this.db
      .rpc('record_usage_time', { p_user_id: userId, p_items: items })
      .abortSignal(AbortSignal.timeout(RECORD_TIMEOUT_MS));
    if (error) throw new Error('保存使用时长失败', { cause: error });
  }
}
