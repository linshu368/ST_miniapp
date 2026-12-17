'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import type {
  CreateCustomReplyStyleRequest,
  CustomReplyStyle,
  CustomReplyStyleData,
  DeleteCustomReplyStyleData,
  GetGenerationConfigData,
  UpdateCustomReplyStyleRequest,
} from '@miniapp/shared';
import { ApiClientError, apiClient } from './client';
import { generationConfigKeys } from './generation-config';

const WRITE_OPTIONS = { timeoutMs: 10_000, totalTimeoutMs: 10_000, transportRetry: false } as const;

export const customReplyStyleKeys = {
  write: ['custom-reply-styles', 'write'] as const,
};

/**
 * 自己加的回复风格跟着 generation-config 一起下发，写完只改缓存里这一条（按 id），
 * 不整表覆盖：连着点几个开关时，先回来的响应不会把后点的状态冲掉。
 */
function updateStyles(
  current: GetGenerationConfigData | undefined,
  change: (styles: CustomReplyStyle[]) => CustomReplyStyle[]
): GetGenerationConfigData | undefined {
  if (!current) return current;
  return {
    ...current,
    config: {
      ...current.config,
      custom_reply_styles: change(current.config.custom_reply_styles ?? []),
    },
  };
}

export function upsertCustomReplyStyle(
  styles: CustomReplyStyle[],
  style: CustomReplyStyle
): CustomReplyStyle[] {
  return styles.some((item) => item.id === style.id)
    ? styles.map((item) => (item.id === style.id ? style : item))
    : [...styles, style];
}

export function isCustomReplyStyleLimitError(error: unknown): boolean {
  return error instanceof ApiClientError && error.status === 409;
}

/** 404 = 这一条已在别的设备删掉了 */
function isGone(error: unknown): boolean {
  return error instanceof ApiClientError && error.status === 404;
}

export function useCreateCustomReplyStyleMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: customReplyStyleKeys.write,
    retry: false,
    mutationFn: (request: CreateCustomReplyStyleRequest) =>
      apiClient<CustomReplyStyleData>('/api/v1/custom-reply-styles', {
        method: 'POST',
        body: JSON.stringify(request),
        ...WRITE_OPTIONS,
      }),
    onSuccess: ({ style }) => {
      queryClient.setQueryData<GetGenerationConfigData>(generationConfigKeys.detail, (current) =>
        updateStyles(current, (styles) => upsertCustomReplyStyle(styles, style))
      );
    },
    onError: (error) => {
      // 满了说明别的设备也加过：重新拉一次，让这里显示的个数和服务端一致
      if (isCustomReplyStyleLimitError(error)) {
        void queryClient.invalidateQueries({ queryKey: generationConfigKeys.detail });
      }
    },
  });
}

interface UpdateVariables {
  id: string;
  request: UpdateCustomReplyStyleRequest;
}

/** 开关走乐观更新（和预设风格一样点了立刻变）；改内容等服务端确认后再换。 */
export function useUpdateCustomReplyStyleMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: customReplyStyleKeys.write,
    retry: false,
    mutationFn: ({ id, request }: UpdateVariables) =>
      apiClient<CustomReplyStyleData>(`/api/v1/custom-reply-styles/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: JSON.stringify(request),
        ...WRITE_OPTIONS,
      }),
    onMutate: async ({ id, request }) => {
      if (request.enabled === undefined) return { previousEnabled: undefined };
      await queryClient.cancelQueries({ queryKey: generationConfigKeys.detail });
      const previous = queryClient
        .getQueryData<GetGenerationConfigData>(generationConfigKeys.detail)
        ?.config.custom_reply_styles?.find((style) => style.id === id);
      queryClient.setQueryData<GetGenerationConfigData>(generationConfigKeys.detail, (current) =>
        updateStyles(current, (styles) =>
          styles.map((style) =>
            style.id === id ? { ...style, enabled: request.enabled as boolean } : style
          )
        )
      );
      return { previousEnabled: previous?.enabled };
    },
    onError: (error, { id, request }, context) => {
      if (isGone(error)) {
        void queryClient.invalidateQueries({ queryKey: generationConfigKeys.detail });
        return;
      }
      if (context?.previousEnabled === undefined) return;
      // 只有还停在这次乐观值上才回滚；用户之后又点过就保留新的
      queryClient.setQueryData<GetGenerationConfigData>(generationConfigKeys.detail, (current) =>
        updateStyles(current, (styles) =>
          styles.map((style) =>
            style.id === id && style.enabled === request.enabled
              ? { ...style, enabled: context.previousEnabled as boolean }
              : style
          )
        )
      );
    },
    onSuccess: ({ style }, { request }) => {
      queryClient.setQueryData<GetGenerationConfigData>(generationConfigKeys.detail, (current) =>
        updateStyles(current, (styles) =>
          styles.map((item) => {
            if (item.id !== style.id) return item;
            // 开关的响应回来时，用户可能又点了一次：开关以本地最新为准，其余字段用服务端的
            const keepLocalEnabled =
              request.enabled !== undefined && item.enabled !== request.enabled;
            return keepLocalEnabled ? { ...style, enabled: item.enabled } : style;
          })
        )
      );
    },
  });
}

export function useDeleteCustomReplyStyleMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: customReplyStyleKeys.write,
    retry: false,
    mutationFn: (id: string) =>
      apiClient<DeleteCustomReplyStyleData>(
        `/api/v1/custom-reply-styles/${encodeURIComponent(id)}`,
        { method: 'DELETE', ...WRITE_OPTIONS }
      ),
    onSuccess: ({ id }) => removeFromCache(id),
    onError: (error, id) => {
      if (isGone(error)) removeFromCache(id);
    },
  });

  function removeFromCache(id: string) {
    queryClient.setQueryData<GetGenerationConfigData>(generationConfigKeys.detail, (current) =>
      updateStyles(current, (styles) => styles.filter((style) => style.id !== id))
    );
  }
}
