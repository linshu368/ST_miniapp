'use client';

import {
  PostUsageTimeDataSchema,
  USAGE_TIME_UPLOAD_TIMEOUT_MS,
  UsageTimeReportSchema,
  type PostUsageTimeData,
  type UsageTimeReport,
} from '@miniapp/shared';

import { apiClient } from './client';

/** 各板块使用时长：低优先级、单次、不重试（累加不是幂等的，重发会重复计数）；页面关闭时靠 keepalive 发出。 */
export async function uploadUsageTime(items: UsageTimeReport['items']): Promise<void> {
  const body = JSON.stringify(UsageTimeReportSchema.parse({ items }));
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), USAGE_TIME_UPLOAD_TIMEOUT_MS);
  try {
    const data = await apiClient<PostUsageTimeData>('/api/telemetry/usage-time', {
      method: 'POST',
      body,
      signal: controller.signal,
      timeoutMs: USAGE_TIME_UPLOAD_TIMEOUT_MS,
      queuePriority: 'background',
      keepalive: true,
    });
    PostUsageTimeDataSchema.parse(data);
  } finally {
    clearTimeout(timer);
  }
}
