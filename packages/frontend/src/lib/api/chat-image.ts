'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  CreateReplyImageData,
  GetChatImageConfigData,
  GetSessionReplyImagesData,
  ReplyImageState,
} from '@miniapp/shared';
import { apiClient } from './client';
import { paymentKeys } from './payment';

const POLL_MS = 2_500;

const chatImageKeys = {
  config: ['chat-image-config'] as const,
  session: (sessionId: string) => ['chat-image', 'session', sessionId] as const,
};

/** 能不能画，以及下一张怎么收。 */
export function useChatImageConfigQuery(enabled: boolean) {
  return useQuery<GetChatImageConfigData>({
    queryKey: chatImageKeys.config,
    enabled,
    queryFn: async ({ signal }) =>
      apiClient<GetChatImageConfigData>('/api/v1/chat-image/config', {
        signal,
        timeoutMs: 10_000,
        totalTimeoutMs: 10_000,
        queuePriority: 'background',
      }),
    staleTime: 30_000,
  });
}

/** 整段对话的图。有在画的才轮询，都有结果就停。 */
export function useSessionImagesQuery(sessionId: string | null, enabled: boolean) {
  const queryClient = useQueryClient();
  return useQuery<GetSessionReplyImagesData>({
    queryKey: chatImageKeys.session(sessionId ?? ''),
    enabled: enabled && Boolean(sessionId),
    queryFn: async ({ signal }) => {
      if (!sessionId) throw new Error('session id is required');
      const next = await apiClient<GetSessionReplyImagesData>(
        `/api/v1/conversations/${encodeURIComponent(sessionId)}/reply-images`,
        { signal, timeoutMs: 10_000, totalTimeoutMs: 10_000, queuePriority: 'background' }
      );
      const before = toReplyImageMap(
        queryClient.getQueryData<GetSessionReplyImagesData>(chatImageKeys.session(sessionId))
      );
      // 有一张刚出结果：免费次数和余额都可能变了（没画出来会退回免费次数）
      if (next.images.some((item) => !item.pending && before.get(item.message_id)?.pending)) {
        void queryClient.invalidateQueries({ queryKey: chatImageKeys.config });
        void queryClient.invalidateQueries({ queryKey: paymentKeys.wallet() });
      }
      return next;
    },
    staleTime: 0,
    refetchInterval: (query) =>
      query.state.data?.images.some((item) => item.pending) ? POLL_MS : false,
  });
}

/** 受理后先把这条标成在画，之后交给轮询。会扣星尘，所以不自动重发。 */
export function useDrawReplyImageMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    retry: false,
    mutationFn: async (input: { sessionId: string; messageId: string; customText?: string }) =>
      apiClient<CreateReplyImageData>(
        `/api/v1/conversations/${encodeURIComponent(input.sessionId)}/messages/${encodeURIComponent(
          input.messageId
        )}/reply-images`,
        {
          method: 'POST',
          timeoutMs: 15_000,
          totalTimeoutMs: 15_000,
          transportRetry: false,
          body: JSON.stringify(input.customText ? { custom_text: input.customText } : {}),
        }
      ),
    onSuccess: async (_data, { sessionId, messageId }) => {
      const queryKey = chatImageKeys.session(sessionId);
      // 受理之前发出的那次轮询还不知道这张图，晚到会把「在画」盖掉、轮询也跟着停
      await queryClient.cancelQueries({ queryKey });
      queryClient.setQueryData<GetSessionReplyImagesData>(queryKey, (current) => {
        const images = current?.images ?? [];
        const previous = images.find((item) => item.message_id === messageId);
        const next: ReplyImageState = {
          message_id: messageId,
          image: previous?.image ?? null,
          pending: true,
          error_code: null,
        };
        return previous
          ? { images: images.map((item) => (item === previous ? next : item)) }
          : { images: [...images, next] };
      });
      void queryClient.invalidateQueries({ queryKey: chatImageKeys.config });
    },
    onError: (_error, { sessionId }) => {
      // 响应丢了但其实已受理、或这条已判为不能画，都以服务端为准
      void queryClient.invalidateQueries({ queryKey: chatImageKeys.session(sessionId) });
      void queryClient.invalidateQueries({ queryKey: chatImageKeys.config });
    },
  });
}

export function toReplyImageMap(
  data: GetSessionReplyImagesData | undefined
): Map<string, ReplyImageState> {
  return new Map((data?.images ?? []).map((item) => [item.message_id, item]));
}
