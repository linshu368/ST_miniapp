'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import type {
  ClaimFeedbackShownData,
  ClaimFeedbackShownRequest,
  RespondFeedbackCampaignsData,
  RespondFeedbackCampaignsRequest,
} from '@miniapp/shared';
import { apiClient } from './client';
import { notificationKeys } from './notifications';
import { paymentKeys } from './payment';

export function claimFeedbackShown(
  input: ClaimFeedbackShownRequest
): Promise<ClaimFeedbackShownData> {
  return apiClient<ClaimFeedbackShownData>('/api/feedback-campaigns/shown', {
    method: 'POST',
    body: JSON.stringify(input),
    queuePriority: 'normal',
  });
}

export function useRespondFeedbackCampaignsMutation() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: RespondFeedbackCampaignsRequest) =>
      apiClient<RespondFeedbackCampaignsData>('/api/feedback-campaigns/respond', {
        method: 'POST',
        body: JSON.stringify(input),
        queuePriority: 'normal',
      }),
    onSuccess: (data) => {
      void client.invalidateQueries({ queryKey: notificationKeys.entryDigest });
      if (data.total_credits > 0) {
        void client.invalidateQueries({ queryKey: paymentKeys.wallet() });
        void client.invalidateQueries({ queryKey: paymentKeys.spending() });
      }
    },
  });
}
