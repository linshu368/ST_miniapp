'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import type {
  CharacterDraft,
  OpenCreatorTestSessionData,
  OpenCreatorTestSessionRequest,
} from '@miniapp/shared';
import { apiClient } from './client';
import { conversationKeys } from './conversations';

/**
 * 打开试聊：没有就建一段；restart=false 接着这一段（卡内容换成这次的），true 从头再聊。
 * 不自动重试：从头再聊重放会把刚开的新一段又作废一次。
 */
export function useOpenCreatorTestSessionMutation(characterId: string) {
  const client = useQueryClient();
  return useMutation({
    retry: false,
    mutationFn: ({ draft, restart }: { draft: CharacterDraft; restart: boolean }) =>
      apiClient<OpenCreatorTestSessionData>(
        `/api/creator/characters/${encodeURIComponent(characterId)}/test-session`,
        {
          method: 'POST',
          body: JSON.stringify({ draft, restart } satisfies OpenCreatorTestSessionRequest),
          timeoutMs: 15_000,
          totalTimeoutMs: 15_000,
          transportRetry: false,
        }
      ),
    onSuccess: (data) => {
      // 卡内容（开场白、名字）换了：详情要按新快照重读。
      void client.invalidateQueries({ queryKey: conversationKeys.detail(data.session.id) });
    },
  });
}
