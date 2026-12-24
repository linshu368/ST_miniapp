'use client';

import { useCallback } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CHAT_IMAGE_INTRO_MAX_REPLIES } from '@miniapp/shared';
import type {
  ChatReplyImage,
  ChooseReplyImageData,
  CreateReplyImageData,
  CreateReplyImageRequest,
  GetChatImageConfigData,
  GetReplyImageVersionsData,
  GetSessionReplyImagesData,
  RecordChatImageIntroData,
  RecordChatImageIntroRequest,
  ReplyImageState,
} from '@miniapp/shared';
import { apiClient } from './client';
import { paymentKeys } from './payment';

const POLL_MS = 2_500;

const chatImageKeys = {
  config: ['chat-image-config'] as const,
  session: (sessionId: string) => ['chat-image', 'session', sessionId] as const,
  versions: (sessionId: string, messageId: string, count: number) =>
    ['chat-image', 'versions', sessionId, messageId, count] as const,
};

const messagePath = (sessionId: string, messageId: string) =>
  `/api/v1/conversations/${encodeURIComponent(sessionId)}/messages/${encodeURIComponent(messageId)}`;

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

/** 记一次入口引导：先改本地，再告诉服务端。没记上只是多引导一次，不提示也不重试。 */
export function useRecordImageIntro() {
  const queryClient = useQueryClient();
  const { mutate } = useMutation({
    retry: false,
    mutationFn: async (event: RecordChatImageIntroRequest['event']) =>
      apiClient<RecordChatImageIntroData>('/api/v1/chat-image/intro-events', {
        method: 'POST',
        timeoutMs: 10_000,
        totalTimeoutMs: 10_000,
        queuePriority: 'background',
        body: JSON.stringify({ event } satisfies RecordChatImageIntroRequest),
      }),
  });
  return useCallback(
    (event: RecordChatImageIntroRequest['event']) => {
      queryClient.setQueryData<GetChatImageConfigData>(chatImageKeys.config, (current) => {
        if (!current?.intro) return current;
        const seen = current.intro.seen_replies + 1;
        const over = event === 'dismissed' || seen >= CHAT_IMAGE_INTRO_MAX_REPLIES;
        return { ...current, intro: over ? null : { seen_replies: seen } };
      });
      mutate(event);
    },
    [mutate, queryClient]
  );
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

/** 一条回复画过的全部图，打开大图才取；只有一张时不用取。多画了一张就按新的张数重取，期间先用旧的。 */
export function useReplyImageVersionsQuery(
  sessionId: string | null,
  messageId: string,
  count: number
) {
  return useQuery<GetReplyImageVersionsData>({
    queryKey: chatImageKeys.versions(sessionId ?? '', messageId, count),
    enabled: Boolean(sessionId) && count > 1,
    queryFn: async ({ signal }) =>
      apiClient<GetReplyImageVersionsData>(
        `${messagePath(sessionId ?? '', messageId)}/reply-images`,
        { signal, timeoutMs: 10_000, totalTimeoutMs: 10_000 }
      ),
    placeholderData: keepPreviousData,
    staleTime: 0,
  });
}

/** 回复下面换成选中的那张：先换上，没存成再按服务端的来。 */
export function useChooseReplyImageMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: { sessionId: string; messageId: string; image: ChatReplyImage }) =>
      apiClient<ChooseReplyImageData>(
        `${messagePath(input.sessionId, input.messageId)}/shown-image`,
        {
          method: 'PUT',
          timeoutMs: 10_000,
          totalTimeoutMs: 10_000,
          body: JSON.stringify({ image_id: input.image.id }),
        }
      ),
    onMutate: async ({ sessionId, messageId, image }) => {
      const queryKey = chatImageKeys.session(sessionId);
      await queryClient.cancelQueries({ queryKey });
      queryClient.setQueryData<GetSessionReplyImagesData>(queryKey, (current) =>
        current
          ? {
              images: current.images.map((item) =>
                item.message_id === messageId ? { ...item, image } : item
              ),
            }
          : current
      );
    },
    onSettled: (_data, _error, { sessionId }) => {
      void queryClient.invalidateQueries({ queryKey: chatImageKeys.session(sessionId) });
    },
  });
}

/** 受理后先把这条标成在画，之后交给轮询。会扣星尘，所以不自动重发。 */
export function useDrawReplyImageMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    retry: false,
    mutationFn: async (input: {
      sessionId: string;
      messageId: string;
      request: CreateReplyImageRequest;
    }) =>
      apiClient<CreateReplyImageData>(
        `${messagePath(input.sessionId, input.messageId)}/reply-images`,
        {
          method: 'POST',
          timeoutMs: 15_000,
          totalTimeoutMs: 15_000,
          transportRetry: false,
          body: JSON.stringify(input.request),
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
          drawn_count: previous?.drawn_count ?? 0,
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
