'use client';

import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import * as Sentry from '@sentry/nextjs';
import {
  CreateCreatorCharacterSchema,
  SaveCreatorCharacterSchema,
  PublishCreatorCharacterSchema,
  SetCreatorVisibilitySchema,
  CreatorCoverRequestSchema,
  CreatorCoverAssetSchema,
  CreatorPolishRequestSchema,
  CreatorPolishEventSchema,
  CreatorPresetDetailDataSchema,
  type CreateCreatorCharacterRequest,
  type SaveCreatorCharacterRequest,
  type PublishCreatorCharacterRequest,
  type SetCreatorVisibilityRequest,
  type DeleteCreatorCharacterData,
  type GetCreatorCharacterData,
  type ListCreatorCharactersData,
  type CreatorCoverRequest,
  type CreatorCoverData,
  type CreatorPolishBucket,
  type CreatorPolishRequest,
  type CreatorPresetId,
  type CreatorPresetDetailData,
  CREATOR_POLISH_BUCKET_HEADER,
  CREATOR_POLISH_BUCKETS,
  CREATOR_POLISH_THINKING_QUERY,
  MAX_CONVERSATION_REASONING_LENGTH,
} from '@miniapp/shared';
import { getRawInitData, INIT_DATA_HEADER } from '@/lib/telegram/auth';
import { currentClientSurface } from '@/lib/policy/defaults';
import { accountScope } from '@/lib/auth/session';
import { API_URL, apiClient, toApiClientError } from './client';
import { favoriteKeys } from './favorites';
import { getMetricDimensions } from '@/lib/perf/env-tags';
import { recordEngineeringEvent, recordEngineeringMeasurement } from '@/lib/perf/grafana';

function creatorClientIdentity(): string {
  return accountScope();
}

export const creatorCharacterKeys = {
  all: ['creator-characters'] as const,
  list: (user = creatorClientIdentity()) => ['creator-characters', user, 'list'] as const,
  detail: (id: string, user = creatorClientIdentity()) =>
    ['creator-characters', user, 'detail', id] as const,
  cover: (id: string, user = creatorClientIdentity()) =>
    ['creator-characters', user, 'cover', id] as const,
  preset: (id: string, user = creatorClientIdentity()) =>
    ['creator-characters', user, 'preset', id] as const,
};

export function useCreatorPresetDetailQuery(id: CreatorPresetId | null) {
  return useQuery({
    queryKey: creatorCharacterKeys.preset(id ?? ''),
    queryFn: async ({ signal }) => {
      const data = CreatorPresetDetailDataSchema.parse(
        await apiClient<CreatorPresetDetailData>(
          `/api/creator/presets/${encodeURIComponent(id!)}`,
          { signal }
        )
      );
      if (data.preset.id !== id) throw new Error('预设详情未正确加载，请重试。');
      return data;
    },
    enabled: Boolean(id),
    staleTime: 5 * 60_000,
    retry: false,
  });
}

export function useCreatorCharactersQuery(enabled = true) {
  return useQuery({
    queryKey: creatorCharacterKeys.list(),
    enabled,
    queryFn: ({ signal }) =>
      apiClient<ListCreatorCharactersData>('/api/creator/characters', { signal }),
    staleTime: 30_000,
  });
}

export function prefetchCreatorCharacterDetail(client: QueryClient, id: string): Promise<void> {
  return client
    .prefetchQuery({
      queryKey: creatorCharacterKeys.detail(id),
      queryFn: ({ signal }) =>
        apiClient<GetCreatorCharacterData>(`/api/creator/characters/${encodeURIComponent(id)}`, {
          signal,
          queuePriority: 'critical',
        }),
      staleTime: 30_000,
    })
    .catch(() => undefined);
}

export function useCreatorCharacterQuery(id: string | undefined) {
  return useQuery({
    queryKey: creatorCharacterKeys.detail(id ?? ''),
    queryFn: ({ signal }) =>
      apiClient<GetCreatorCharacterData>(`/api/creator/characters/${encodeURIComponent(id!)}`, {
        signal,
        queuePriority: 'critical',
      }),
    enabled: Boolean(id),
    staleTime: 30_000,
  });
}

export function useSaveCreatorCharacterMutation() {
  const client = useQueryClient();
  const identity = creatorClientIdentity();
  return useMutation({
    retry: false,
    mutationFn: async (
      input:
        | { id: string; body: SaveCreatorCharacterRequest }
        | { body: CreateCreatorCharacterRequest; id?: undefined }
    ) => {
      const body = input.id
        ? SaveCreatorCharacterSchema.parse(input.body)
        : CreateCreatorCharacterSchema.parse(input.body);
      return apiClient<GetCreatorCharacterData>(
        input.id
          ? `/api/creator/characters/${encodeURIComponent(input.id)}`
          : '/api/creator/characters',
        {
          method: input.id ? 'PATCH' : 'POST',
          body: JSON.stringify(body),
          timeoutMs: 30_000,
        }
      );
    },
    onSuccess: (data) => {
      client.setQueryData(creatorCharacterKeys.detail(data.character.id, identity), data);
      void client.invalidateQueries({ queryKey: creatorCharacterKeys.list(identity) });
    },
  });
}

export function usePublishCreatorCharacterMutation() {
  const client = useQueryClient();
  const identity = creatorClientIdentity();
  return useMutation({
    retry: false,
    mutationFn: ({ id, body }: { id: string; body: PublishCreatorCharacterRequest }) =>
      apiClient<GetCreatorCharacterData>(
        `/api/creator/characters/${encodeURIComponent(id)}/publish`,
        {
          method: 'POST',
          body: JSON.stringify(PublishCreatorCharacterSchema.parse(body)),
          timeoutMs: 75_000,
        }
      ),
    onSuccess: (data) => {
      client.setQueryData(creatorCharacterKeys.detail(data.character.id, identity), data);
      void client.invalidateQueries({ queryKey: creatorCharacterKeys.list(identity) });
      void client.invalidateQueries({ queryKey: ['characters'] });
      void client.invalidateQueries({ queryKey: favoriteKeys.all });
    },
  });
}

export function useSetCreatorVisibilityMutation() {
  const client = useQueryClient();
  const identity = creatorClientIdentity();
  return useMutation({
    retry: false,
    mutationFn: ({ id, body }: { id: string; body: SetCreatorVisibilityRequest }) =>
      apiClient<GetCreatorCharacterData>(
        `/api/creator/characters/${encodeURIComponent(id)}/visibility`,
        {
          method: 'PUT',
          body: JSON.stringify(SetCreatorVisibilitySchema.parse(body)),
          timeoutMs: 75_000,
        }
      ),
    onSuccess: (data) => {
      client.setQueryData(creatorCharacterKeys.detail(data.character.id, identity), data);
      void client.invalidateQueries({ queryKey: creatorCharacterKeys.list(identity) });
      void client.invalidateQueries({ queryKey: ['characters'] });
      void client.invalidateQueries({ queryKey: favoriteKeys.all });
    },
  });
}

export function useDeleteCreatorCharacterMutation() {
  const client = useQueryClient();
  const identity = creatorClientIdentity();
  return useMutation({
    retry: false,
    mutationFn: (id: string) =>
      apiClient<DeleteCreatorCharacterData>(`/api/creator/characters/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        timeoutMs: 15_000,
      }),
    onSuccess: (_data, id) => {
      // Drop it right away so the card does not linger until the list refetch returns.
      client.setQueryData<ListCreatorCharactersData>(creatorCharacterKeys.list(identity), (list) =>
        list ? { ...list, characters: list.characters.filter((card) => card.id !== id) } : list
      );
      client.removeQueries({ queryKey: creatorCharacterKeys.detail(id, identity) });
      void client.invalidateQueries({ queryKey: creatorCharacterKeys.list(identity) });
      void client.invalidateQueries({ queryKey: ['characters'] });
      void client.invalidateQueries({ queryKey: favoriteKeys.all });
    },
  });
}

export function useCreatorCoverQuery(id: string | null | undefined) {
  return useQuery({
    queryKey: creatorCharacterKeys.cover(id ?? ''),
    queryFn: async ({ signal }) => {
      const data = await apiClient<CreatorCoverData>(
        `/api/creator/covers/${encodeURIComponent(id!)}`,
        { signal }
      );
      return { asset: CreatorCoverAssetSchema.parse(data.asset) };
    },
    enabled: Boolean(id),
    // Signed image URLs need refreshing even when the persistent asset ID stays unchanged.
    staleTime: 5 * 60_000,
    refetchInterval: 10 * 60_000,
  });
}

export function useCreateCreatorCoverMutation() {
  const client = useQueryClient();
  const identity = creatorClientIdentity();
  return useMutation({
    retry: false,
    mutationFn: async (body: CreatorCoverRequest) => {
      const data = await apiClient<CreatorCoverData>('/api/creator/covers', {
        method: 'POST',
        body: JSON.stringify(CreatorCoverRequestSchema.parse(body)),
        timeoutMs: 60_000,
        // 请求体的 id 由客户端生成，createCreatorCoverAsset 按这个 id 做了“先查是否已存在
        // 再写”的幂等处理：传输层失败后原样重放，不会重复建资产。沿用 GET 的传输层重试，
        // 吸收生产排查发现的那类“数据已传完、等响应时客户端掉线”的瞬时抖动。
        idempotent: true,
      });
      return { asset: CreatorCoverAssetSchema.parse(data.asset) };
    },
    onSuccess: (data) =>
      client.setQueryData(creatorCharacterKeys.cover(data.asset.id, identity), data),
  });
}

export interface PolishInput {
  body: CreatorPolishRequest;
  signal: AbortSignal;
  onText: (text: string) => void;
  /** 传了才向后端要思考（?thinking=1）；收到的是累计的思考全文，reset 时变回空串 */
  onThinking?: (thinking: string) => void;
}

type CreatorPolishOutcome = 'complete' | 'error' | 'aborted' | 'timeout';

class CreatorPolishTiming {
  private readonly startedAt = performance.now();
  private firstTextRecorded = false;
  private finished = false;
  /** 背景润色首发分桶（后端响应头给出）；开场白、旧后端、出错没拿到响应时没有，不带这个标签 */
  private bucket: CreatorPolishBucket | null = null;

  constructor(private readonly target: CreatorPolishRequest['target']) {}

  headers(response: Response): void {
    const bucket = response.headers.get(CREATOR_POLISH_BUCKET_HEADER);
    this.bucket = CREATOR_POLISH_BUCKETS.find((item) => item === bucket) ?? null;
    this.measure('creator.polish.headers', 'creator.polish.headers.duration', {
      status_class: `${Math.floor(response.status / 100)}xx`,
    });
  }

  firstText(): void {
    if (this.firstTextRecorded) return;
    this.firstTextRecorded = true;
    this.measure('creator.polish.first_text', 'creator.polish.first_text.duration');
  }

  finish(outcome: CreatorPolishOutcome): void {
    if (this.finished) return;
    this.finished = true;
    this.measure('creator.polish.full', 'creator.polish.duration', { outcome });
    this.safely(() =>
      recordEngineeringEvent('creator.polish.terminal', {
        target: this.target,
        ...this.bucketTag(),
        outcome,
        source_measurement_version: 'creator_polish_v1',
      })
    );
  }

  private measure(
    engineeringName: 'creator.polish.headers' | 'creator.polish.first_text' | 'creator.polish.full',
    sentryName:
      | 'creator.polish.headers.duration'
      | 'creator.polish.first_text.duration'
      | 'creator.polish.duration',
    attributes: Readonly<Record<string, string>> = {}
  ): void {
    const durationMs = performance.now() - this.startedAt;
    const tags = {
      target: this.target,
      ...this.bucketTag(),
      ...attributes,
      source_measurement_version: 'creator_polish_v1',
    };
    this.safely(() => recordEngineeringMeasurement(engineeringName, durationMs, tags));
    this.safely(() =>
      Sentry.metrics.distribution(sentryName, durationMs, {
        unit: 'millisecond',
        attributes: { ...tags, ...getMetricDimensions() },
      })
    );
  }

  private bucketTag(): { polish_bucket?: CreatorPolishBucket } {
    return this.bucket ? { polish_bucket: this.bucket } : {};
  }

  private safely(run: () => void): void {
    try {
      run();
    } catch {
      // Telemetry is best-effort and cannot alter streamed text delivery.
    }
  }
}

/** Streaming stays in the API layer. A lost terminal event preserves all received text for adoption. */
export async function streamCreatorPolish({
  body,
  signal,
  onText,
  onThinking,
}: PolishInput): Promise<string> {
  const validated = CreatorPolishRequestSchema.parse(body);
  const timing = new CreatorPolishTiming(validated.target);
  const controller = new AbortController();
  const abort = () => controller.abort(signal.reason);
  if (signal.aborted) abort();
  else signal.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(
    () => controller.abort(new Error('润色等待较久，已有内容已保留。')),
    190_000
  );
  const headers = new Headers({
    'Content-Type': 'application/json',
    'X-Client-Surface': currentClientSurface(),
  });
  const initData = getRawInitData();
  if (initData) headers.set(INIT_DATA_HEADER, initData);
  try {
    const query = onThinking ? `?${CREATOR_POLISH_THINKING_QUERY}=1` : '';
    const response = await fetch(`${API_URL}/api/creator/polish${query}`, {
      method: 'POST',
      credentials: initData ? 'omit' : 'include',
      headers,
      body: JSON.stringify(validated),
      signal: controller.signal,
    });
    timing.headers(response);
    if (response.status === 401 && !initData && typeof window !== 'undefined')
      window.dispatchEvent(new Event('st_auth_expired'));
    if (!response.ok)
      throw toApiClientError(response.status, await response.json().catch(() => null));
    if (!response.body) throw new Error('未收到润色内容，请重试。原稿已保留。');
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let text = '';
    let thinking = '';
    let done = false;
    const consume = (line: string) => {
      if (!line.trim()) return;
      const event = CreatorPolishEventSchema.parse(JSON.parse(line));
      if (event.type === 'error') throw new Error(event.message);
      if (event.type === 'done') done = true;
      if (event.type === 'reset') {
        text = '';
        onText(text);
        // 兜底从头重写：首发的思考也一起清掉（与对话的出字后重写一致）
        if (thinking) {
          thinking = '';
          onThinking?.(thinking);
        }
      }
      if (event.type === 'thinking' && event.text) {
        thinking = (thinking + event.text).slice(0, MAX_CONVERSATION_REASONING_LENGTH);
        onThinking?.(thinking);
      }
      if (event.type === 'delta') {
        text += event.text;
        onText(text);
        if (event.text.trim()) timing.firstText();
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
      if (!done || !text.trim())
        throw new Error('这次润色未完整完成。已有内容仍可采用，原稿已保留。');
      timing.finish('complete');
      return text;
    } finally {
      await reader.cancel().catch(() => undefined);
      reader.releaseLock();
    }
  } catch (error) {
    timing.finish(controller.signal.aborted ? (signal.aborted ? 'aborted' : 'timeout') : 'error');
    throw error;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', abort);
  }
}

export function useCreatorPolishMutation() {
  return useMutation({ mutationFn: streamCreatorPolish, retry: false });
}
