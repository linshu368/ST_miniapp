'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { SubmitCharacterReportData, SubmitCharacterReportRequest } from '@miniapp/shared';

import { apiClient } from './client';
import { supportKeys } from './support';

export function useSubmitCharacterReportMutation(characterId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationKey: ['character-report', characterId],
    mutationFn: (input: SubmitCharacterReportRequest) =>
      apiClient<SubmitCharacterReportData>(
        `/api/characters/${encodeURIComponent(characterId)}/report`,
        {
          method: 'POST',
          body: JSON.stringify(input),
          timeoutMs: 25_000,
        }
      ),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: supportKeys.conversation });
    },
  });
}
