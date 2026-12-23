import type { YearReviewEventAction, YearReviewEventData } from '@miniapp/shared';
import { apiClient } from './client';

/** 记一笔就好；失败不重试，最多下次打开再浮现一次。 */
export function recordYearReviewEvent(
  action: YearReviewEventAction
): Promise<YearReviewEventData | null> {
  return apiClient<YearReviewEventData>('/api/year-review/event', {
    method: 'POST',
    body: JSON.stringify({ action }),
    timeoutMs: 5000,
    queuePriority: 'background',
  }).catch(() => null);
}
