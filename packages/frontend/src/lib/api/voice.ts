'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  CreateMessageVoiceData,
  GetSessionVoiceData,
  GetVoiceConfigData,
  MessageVoice,
  PatchVoiceConfigData,
  PatchVoiceConfigRequest,
} from '@miniapp/shared';
import { apiClient } from './client';
import { paymentKeys } from './payment';

export const voiceKeys = {
  config: ['voice-config'] as const,
  session: (sessionId: string) => ['voice', 'session', sessionId] as const,
};

/** 用户级音色、播放倍速及下一次生成的实时费用。 */
export function useVoiceConfigQuery(enabled = true) {
  return useQuery<GetVoiceConfigData>({
    queryKey: voiceKeys.config,
    enabled,
    queryFn: async ({ signal }) =>
      apiClient<GetVoiceConfigData>('/api/v1/voice/config', {
        signal,
        timeoutMs: 10_000,
        totalTimeoutMs: 10_000,
        queuePriority: 'background',
      }),
    // 语音生成完成或偏好变更时会主动 invalidate；30s 短缓存避免频繁进出聊天页重复拉取。
    staleTime: 30_000,
  });
}

const voiceConfigWriteKey = ['voice-config', 'write'] as const;

/**
 * 换音色、调倍速：点了立刻高亮，后台按点击顺序保存。
 * 失败只退回还停在这次值上的字段并重读；后面还有排队的写入时先不回写这次结果，免得高亮闪回。
 */
export function usePatchVoiceConfigMutation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationKey: voiceConfigWriteKey,
    scope: { id: 'voice-config-write' },
    mutationFn: async (request: PatchVoiceConfigRequest) =>
      apiClient<PatchVoiceConfigData>('/api/v1/voice/config', {
        method: 'PATCH',
        body: JSON.stringify(request),
      }),
    onMutate: async (request) => {
      await queryClient.cancelQueries({ queryKey: voiceKeys.config });
      const previous = queryClient.getQueryData<GetVoiceConfigData>(voiceKeys.config);
      if (previous) {
        queryClient.setQueryData<GetVoiceConfigData>(voiceKeys.config, {
          ...previous,
          config: {
            ...previous.config,
            ...(request.voice_id !== undefined ? { voice_id: request.voice_id } : {}),
            ...(request.playback_rate !== undefined
              ? { playback_rate: request.playback_rate }
              : {}),
          },
        });
      }
      return { previous: previous?.config };
    },
    onError: (_error, request, context) => {
      const previous = context?.previous;
      if (previous) {
        queryClient.setQueryData<GetVoiceConfigData>(voiceKeys.config, (current) => {
          if (!current) return current;
          const config = { ...current.config };
          if (request.voice_id !== undefined && config.voice_id === request.voice_id)
            config.voice_id = previous.voice_id;
          if (request.playback_rate !== undefined && config.playback_rate === request.playback_rate)
            config.playback_rate = previous.playback_rate;
          return { ...current, config };
        });
      }
      void queryClient.invalidateQueries({ queryKey: voiceKeys.config });
    },
    onSuccess: (data) => {
      if (queryClient.isMutating({ mutationKey: voiceConfigWriteKey }) > 1) return;
      queryClient.setQueryData<GetVoiceConfigData>(voiceKeys.config, data);
    },
  });
}

/**
 * 整段对话的语音，按会话整取。
 *
 * 生成是后台异步跑的，没有推送通道，只能轮询；有 pending 才轮询，
 * 全部收口后自动停下——否则每个开着的聊天页都会一直在打这个接口。
 */
export function useSessionVoiceQuery(
  sessionId: string | undefined,
  options: { enabled?: boolean } = {}
) {
  const queryClient = useQueryClient();
  return useQuery<GetSessionVoiceData>({
    queryKey: voiceKeys.session(sessionId ?? ''),
    enabled: Boolean(sessionId) && options.enabled !== false,
    queryFn: async ({ signal }) => {
      if (!sessionId) throw new Error('session id is required');
      const next = await apiClient<GetSessionVoiceData>(
        `/api/v1/conversations/${encodeURIComponent(sessionId)}/voice`,
        { signal, timeoutMs: 10_000, totalTimeoutMs: 10_000, queuePriority: 'background' }
      );
      const current = queryClient.getQueryData<GetSessionVoiceData>(voiceKeys.session(sessionId));
      const previousByMessage = toVoiceMap(current);
      // 在会话查询完成处收敛一次：包括失败释放额度，历史终态不随每轮轮询重复刷新。
      if (
        next.audio.some((item) => {
          const previous = previousByMessage.get(item.message_id);
          return (
            item.status !== 'pending' &&
            (!previous ||
              previous.status !== item.status ||
              previous.created_at !== item.created_at)
          );
        })
      ) {
        void queryClient.invalidateQueries({ queryKey: voiceKeys.config });
        void queryClient.invalidateQueries({ queryKey: paymentKeys.wallet() });
      }
      return next;
    },
    staleTime: 0,
    refetchInterval: (query) =>
      query.state.data?.audio.some((item) => item.status === 'pending') ? 2_000 : false,
  });
}

/** customText 为空 = 默认链路，由写稿模型从回复正文里挑台词 */
export interface GenerateVoiceInput {
  messageId: string;
  customText?: string;
}

/**
 * 受理生成。后端返回 202 + 一条 pending 记录，先塞进缓存让按钮立刻变成「生成中」，
 * 之后交给上面的轮询接管——不这样做的话，要等下一次轮询才有反馈，点下去像没反应。
 */
export function useGenerateVoiceMutation(sessionId: string | undefined) {
  const queryClient = useQueryClient();

  return useMutation({
    retry: false,
    mutationFn: async ({ messageId, customText }: GenerateVoiceInput) => {
      if (!sessionId) throw new Error('session id is required');
      return apiClient<CreateMessageVoiceData>(
        `/api/v1/conversations/${encodeURIComponent(sessionId)}/messages/${encodeURIComponent(
          messageId
        )}/voice`,
        {
          method: 'POST',
          timeoutMs: 15_000,
          totalTimeoutMs: 15_000,
          transportRetry: false,
          ...(customText ? { body: JSON.stringify({ custom_text: customText }) } : {}),
        }
      );
    },
    onSuccess: (data) => {
      if (!sessionId) return;
      queryClient.setQueryData<GetSessionVoiceData>(voiceKeys.session(sessionId), (current) =>
        mergeAudio(current, data.audio)
      );
      void queryClient.invalidateQueries({ queryKey: voiceKeys.config });
      if (data.audio.status !== 'pending') {
        void queryClient.invalidateQueries({ queryKey: paymentKeys.wallet() });
      }
    },
    onError: () => {
      // 失败态由后端记录，重取一次拿准确的错误码，别让 UI 卡在「生成中」
      if (!sessionId) return;
      void queryClient.invalidateQueries({ queryKey: voiceKeys.session(sessionId) });
      void queryClient.invalidateQueries({ queryKey: voiceKeys.config });
    },
  });
}

function mergeAudio(
  current: GetSessionVoiceData | undefined,
  next: MessageVoice
): GetSessionVoiceData {
  const rest = (current?.audio ?? []).filter((item) => item.message_id !== next.message_id);
  return { audio: [...rest, next] };
}

/** 按 message_id 建索引，消息列表渲染时按 id 直接取，不用每条都遍历一遍 */
export function toVoiceMap(data: GetSessionVoiceData | undefined): Map<string, MessageVoice> {
  return new Map((data?.audio ?? []).map((item) => [item.message_id, item]));
}
