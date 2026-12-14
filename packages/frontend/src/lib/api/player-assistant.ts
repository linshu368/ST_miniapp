'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  PlayerAssistantChatEventSchema,
  PlayerAssistantChatRequestSchema,
  PlayerAssistantDocDataSchema,
  PlayerAssistantHandoffDataSchema,
  PlayerAssistantHandoffRequestSchema,
  PlayerAssistantManualTreeDataSchema,
  type PlayerAssistantChatRequest,
  type PlayerAssistantDocData,
  type PlayerAssistantHandoffData,
  type PlayerAssistantHandoffRequest,
  type PlayerAssistantManualTreeData,
} from '@miniapp/shared';
import { currentClientSurface } from '@/lib/policy/defaults';
import { getRawInitData, INIT_DATA_HEADER } from '@/lib/telegram/auth';
import { API_URL, apiClient, toApiClientError } from './client';
import { supportKeys } from './support';

export const playerAssistantKeys = {
  manual: () => ['player-assistant', 'manual'] as const,
  doc: (path: string) => ['player-assistant', 'doc', path] as const,
};

export function playerAssistantAssetUrl(assetPath: string): string {
  return `${API_URL}/api/player/assistant/manual/asset?path=${encodeURIComponent(assetPath)}`;
}

export function usePlayerAssistantManualQuery(enabled: boolean) {
  return useQuery({
    queryKey: playerAssistantKeys.manual(),
    enabled,
    staleTime: 5 * 60_000,
    retry: 1,
    queryFn: async ({ signal }) => {
      const data = await apiClient<PlayerAssistantManualTreeData>('/api/player/assistant/manual', {
        signal,
      });
      return PlayerAssistantManualTreeDataSchema.parse(data);
    },
  });
}

export function usePlayerAssistantDocQuery(docPath: string | null) {
  return useQuery({
    queryKey: playerAssistantKeys.doc(docPath ?? ''),
    enabled: Boolean(docPath),
    staleTime: 5 * 60_000,
    retry: 1,
    queryFn: async ({ signal }) => {
      const data = await apiClient<PlayerAssistantDocData>(
        `/api/player/assistant/manual/doc?path=${encodeURIComponent(docPath!)}`,
        { signal }
      );
      return PlayerAssistantDocDataSchema.parse(data);
    },
  });
}

export interface PlayerAssistantStreamInput {
  body: PlayerAssistantChatRequest;
  signal: AbortSignal;
  onText: (text: string) => void;
}

/** 游玩AI助手流式问答客户端（NDJSON），支持中断、超时与兜底 reset 重绘。 */
export async function streamPlayerAssistantChat({
  body,
  signal,
  onText,
}: PlayerAssistantStreamInput): Promise<string> {
  const validated = PlayerAssistantChatRequestSchema.parse(body);
  const controller = new AbortController();
  const abort = () => controller.abort(signal.reason);
  if (signal.aborted) abort();
  else signal.addEventListener('abort', abort, { once: true });

  const timer = setTimeout(
    () => controller.abort(new Error('回答等待较久，请再试一次。')),
    130_000
  );
  const headers = new Headers({
    'Content-Type': 'application/json',
    'X-Client-Surface': currentClientSurface(),
  });
  const initData = getRawInitData();
  if (initData) headers.set(INIT_DATA_HEADER, initData);

  try {
    const response = await fetch(`${API_URL}/api/player/assistant/chat`, {
      method: 'POST',
      credentials: initData ? 'omit' : 'include',
      headers,
      body: JSON.stringify(validated),
      signal: controller.signal,
    });
    if (response.status === 401 && !initData && typeof window !== 'undefined') {
      window.dispatchEvent(new Event('st_auth_expired'));
    }
    if (!response.ok) {
      throw toApiClientError(response.status, await response.json().catch(() => null));
    }
    if (!response.body) throw new Error('AI玩法助手暂时没有回复，请重试。');

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let text = '';
    let done = false;

    const consume = (line: string) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      const event = PlayerAssistantChatEventSchema.parse(JSON.parse(trimmed));
      if (event.type === 'delta') {
        text += event.text;
        onText(text);
      } else if (event.type === 'reset') {
        text = '';
        onText('');
      } else if (event.type === 'done') {
        done = true;
      } else {
        throw new Error(event.message);
      }
    };

    try {
      while (!done) {
        const chunk = await reader.read();
        buffer += decoder.decode(chunk.value, { stream: !chunk.done });
        let boundary: number;
        while ((boundary = buffer.indexOf('\n')) >= 0) {
          consume(buffer.slice(0, boundary));
          buffer = buffer.slice(boundary + 1);
        }
        if (chunk.done) {
          consume(buffer);
          break;
        }
      }
      if (!done || !text.trim()) throw new Error('刚才回答中途断开了，你可以再问一次。');
      return text;
    } finally {
      await reader.cancel().catch(() => undefined);
      reader.releaseLock();
    }
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', abort);
  }
}

/** 聊满 3 轮后转人工客服：直连现有客服通路，成功后刷新客服会话缓存。 */
export function usePlayerAssistantHandoffMutation() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (
      input: PlayerAssistantHandoffRequest
    ): Promise<PlayerAssistantHandoffData> => {
      const validated = PlayerAssistantHandoffRequestSchema.parse(input);
      const data = await apiClient<PlayerAssistantHandoffData>('/api/player/assistant/handoff', {
        method: 'POST',
        body: JSON.stringify(validated),
      });
      return PlayerAssistantHandoffDataSchema.parse(data);
    },
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: supportKeys.conversation });
      void client.invalidateQueries({ queryKey: supportKeys.unread });
    },
  });
}
