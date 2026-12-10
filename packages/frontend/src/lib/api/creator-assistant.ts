'use client';

import { useQuery } from '@tanstack/react-query';
import {
  CreatorAssistantChatEventSchema,
  CreatorAssistantChatRequestSchema,
  CreatorAssistantDocDataSchema,
  CreatorAssistantManualTreeDataSchema,
  type CreatorAssistantChatRequest,
  type CreatorAssistantDocData,
  type CreatorAssistantManualTreeData,
} from '@miniapp/shared';
import { currentClientSurface } from '@/lib/policy/defaults';
import { getRawInitData, INIT_DATA_HEADER } from '@/lib/telegram/auth';
import { API_URL, apiClient, toApiClientError } from './client';

export const creatorAssistantKeys = {
  manual: () => ['creator-assistant', 'manual'] as const,
  doc: (path: string) => ['creator-assistant', 'doc', path] as const,
};

export function creatorAssistantAssetUrl(assetPath: string): string {
  return `${API_URL}/api/creator/assistant/manual/asset?path=${encodeURIComponent(assetPath)}`;
}

export function useCreatorAssistantManualQuery(enabled: boolean) {
  return useQuery({
    queryKey: creatorAssistantKeys.manual(),
    enabled,
    staleTime: 5 * 60_000,
    retry: 1,
    queryFn: async ({ signal }) => {
      const data = await apiClient<CreatorAssistantManualTreeData>(
        '/api/creator/assistant/manual',
        { signal }
      );
      return CreatorAssistantManualTreeDataSchema.parse(data);
    },
  });
}

export function useCreatorAssistantDocQuery(docPath: string | null) {
  return useQuery({
    queryKey: creatorAssistantKeys.doc(docPath ?? ''),
    enabled: Boolean(docPath),
    staleTime: 5 * 60_000,
    retry: 1,
    queryFn: async ({ signal }) => {
      const data = await apiClient<CreatorAssistantDocData>(
        `/api/creator/assistant/manual/doc?path=${encodeURIComponent(docPath!)}`,
        { signal }
      );
      return CreatorAssistantDocDataSchema.parse(data);
    },
  });
}

export interface AssistantStreamInput {
  body: CreatorAssistantChatRequest;
  signal: AbortSignal;
  onText: (text: string) => void;
}

export async function streamCreatorAssistantChat({
  body,
  signal,
  onText,
}: AssistantStreamInput): Promise<string> {
  const validated = CreatorAssistantChatRequestSchema.parse(body);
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
    const response = await fetch(`${API_URL}/api/creator/assistant/chat`, {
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
    if (!response.body) throw new Error('写卡助手暂时没有回复，请重试。');

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let text = '';
    let done = false;

    const consume = (line: string) => {
      if (!line.trim()) return;
      const event = CreatorAssistantChatEventSchema.parse(JSON.parse(line));
      if (event.type === 'error') throw new Error(event.message);
      if (event.type === 'done') done = true;
      if (event.type === 'reset') {
        text = '';
        onText(text);
      }
      if (event.type === 'delta') {
        text += event.text;
        onText(text);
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
