'use client';

import { createContext, useContext } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  GetGenerationConfigData,
  PatchGenerationConfigData,
  PatchGenerationConfigRequest,
  UserGenerationConfig,
} from '@miniapp/shared';
import { apiClient } from './client';

export const generationConfigKeys = {
  detail: ['generation-config'] as const,
  patch: ['generation-config', 'patch'] as const,
};

/**
 * 角色卡试聊页提供：「自定义」显示的是平时的配置叠上试聊那份，改动只写本机那份、不碰账号设置。
 * 普通聊天页没有它，照常读写账号设置。
 */
export interface GenerationConfigOverride {
  apply: (data: GetGenerationConfigData) => GetGenerationConfigData;
  save: (request: PatchGenerationConfigRequest) => void;
  setCustomStyleEnabled: (id: string, enabled: boolean) => void;
  /** 和平时有不一样的项：显示「恢复成平时的」 */
  customized: boolean;
  reset: () => void;
}
export const GenerationConfigOverrideContext = createContext<GenerationConfigOverride | null>(null);
export function useGenerationConfigOverride(): GenerationConfigOverride | null {
  return useContext(GenerationConfigOverrideContext);
}

interface PatchGenerationConfigMutationOptions {
  shouldOptimisticallyUpdate?: (request: PatchGenerationConfigRequest) => boolean;
}

type GenerationConfigPatchField = keyof PatchGenerationConfigRequest;

interface OptimisticGenerationConfigContext {
  optimistic: boolean;
  previousConfig?: UserGenerationConfig;
}

function patchFields(request: PatchGenerationConfigRequest): GenerationConfigPatchField[] {
  return Object.keys(request) as GenerationConfigPatchField[];
}

/** 只覆盖本次 PATCH 指定的字段，避免并发保存时旧响应抹掉其他乐观值。 */
export function mergeGenerationConfigPatch(
  current: GetGenerationConfigData,
  patch: PatchGenerationConfigRequest
): GetGenerationConfigData {
  const { pref_reply_styles: stylePatch, ...fields } = patch;
  return {
    ...current,
    config: {
      ...current.config,
      ...fields,
      ...(stylePatch
        ? { pref_reply_styles: { ...current.config.pref_reply_styles, ...stylePatch } }
        : {}),
    },
  };
}

/**
 * 单字段失败只回滚仍停留在该次乐观值上的字段。
 * 若用户随后又改过同一字段，或另一个 mutation 已更新它，就保留更新后的值。
 */
export function rollbackGenerationConfigPatch(
  current: GetGenerationConfigData,
  request: PatchGenerationConfigRequest,
  previousConfig: UserGenerationConfig
): GetGenerationConfigData {
  const config = { ...current.config };
  for (const field of patchFields(request)) {
    if (field === 'pref_reply_styles') {
      const styles = { ...config.pref_reply_styles };
      for (const [id, value] of Object.entries(request.pref_reply_styles ?? {})) {
        if (!Object.is(styles[id], value)) continue;
        const previous = previousConfig.pref_reply_styles;
        if (previous && Object.prototype.hasOwnProperty.call(previous, id))
          styles[id] = previous[id]!;
        else delete styles[id];
      }
      if (Object.keys(styles).length > 0 || previousConfig.pref_reply_styles !== undefined)
        config.pref_reply_styles = styles;
      else delete config.pref_reply_styles;
      continue;
    }
    if (Object.is(config[field], request[field])) {
      Object.assign(config, { [field]: previousConfig[field] });
    }
  }
  return { ...current, config };
}

/**
 * 服务端响应只确认本次写入的字段；其余字段可能已有另一笔乐观更新，不能被旧快照覆盖。
 */
export function mergeGenerationConfigResponse(
  current: GetGenerationConfigData,
  response: PatchGenerationConfigData,
  request: PatchGenerationConfigRequest,
  onlyIfUnchanged = true
): GetGenerationConfigData {
  const config = { ...current.config };
  for (const field of patchFields(request)) {
    if (field === 'pref_reply_styles') {
      const styles = { ...config.pref_reply_styles };
      for (const [id, value] of Object.entries(request.pref_reply_styles ?? {})) {
        if (!onlyIfUnchanged || Object.is(styles[id], value))
          styles[id] = response.config.pref_reply_styles?.[id] === true;
      }
      config.pref_reply_styles = styles;
      continue;
    }
    if (!onlyIfUnchanged || Object.is(config[field], request[field])) {
      Object.assign(config, { [field]: response.config[field] });
    }
  }
  return {
    ...current,
    config,
    word_count_tiers: response.word_count_tiers,
    ...(response.reply_style_options !== undefined
      ? { reply_style_options: response.reply_style_options }
      : {}),
  };
}

/**
 * 用户级生成配置。对该用户的所有会话生效，没有会话级覆盖，
 * 所以 key 不带 sessionId，切会话不必重取。
 */
export function useGenerationConfigQuery(enabled = true) {
  const override = useGenerationConfigOverride();
  return useQuery<GetGenerationConfigData>({
    queryKey: generationConfigKeys.detail,
    enabled,
    select: override?.apply,
    queryFn: async ({ signal }) =>
      apiClient<GetGenerationConfigData>('/api/v1/generation-config', {
        signal,
        timeoutMs: 10_000,
        totalTimeoutMs: 10_000,
      }),
    staleTime: 5 * 60 * 1000,
  });
}

/**
 * 只修改用户级回复偏好；动态回复风格按选项 id 局部合并。
 * 切模型不走这里——那要走 /api/v1/models/select，它带着「切到付费模型前先查余额」的闸门。
 */
export function usePatchGenerationConfigMutation({
  shouldOptimisticallyUpdate,
}: PatchGenerationConfigMutationOptions = {}) {
  const queryClient = useQueryClient();
  const override = useGenerationConfigOverride();

  return useMutation({
    mutationKey: generationConfigKeys.patch,
    retry: false,
    mutationFn: async (request: PatchGenerationConfigRequest) => {
      // 试聊：只记本机那份，账号缓存与服务端都不动
      if (override) {
        override.save(request);
        return null;
      }
      return apiClient<PatchGenerationConfigData>('/api/v1/generation-config', {
        method: 'PATCH',
        body: JSON.stringify(request),
        timeoutMs: 10_000,
        totalTimeoutMs: 10_000,
        transportRetry: false,
      });
    },
    onMutate: async (request): Promise<OptimisticGenerationConfigContext> => {
      const optimistic = !override && (shouldOptimisticallyUpdate?.(request) ?? false);
      if (!optimistic) return { optimistic };

      await queryClient.cancelQueries({ queryKey: generationConfigKeys.detail });
      const previous = queryClient.getQueryData<GetGenerationConfigData>(
        generationConfigKeys.detail
      );

      if (previous) {
        queryClient.setQueryData<GetGenerationConfigData>(
          generationConfigKeys.detail,
          mergeGenerationConfigPatch(previous, request)
        );
      }

      return { optimistic, previousConfig: previous?.config };
    },
    onError: (_error, _request, context) => {
      if (context?.optimistic && context.previousConfig) {
        queryClient.setQueryData<GetGenerationConfigData>(generationConfigKeys.detail, (current) =>
          current
            ? rollbackGenerationConfigPatch(current, _request, context.previousConfig!)
            : current
        );
      }
    },
    onSuccess: (data, request, context) => {
      if (!data) return;
      queryClient.setQueryData<GetGenerationConfigData>(generationConfigKeys.detail, (current) =>
        current
          ? mergeGenerationConfigResponse(current, data, request, context?.optimistic ?? false)
          : data
      );
    },
  });
}
