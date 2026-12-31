'use client';

import {
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import type {
  CancelConversationTurnData,
  CancelConversationTurnRequest,
  ChatMessage,
  ChangeChatMessageData,
  ChangeChatMessageRequest,
  CreateConversationData,
  DeleteConversationData,
  ForkConversationData,
  ForkConversationRequest,
  GetConversationData,
  GetReplyVersionsData,
  ListConversationsData,
  SetMessageLikeData,
  SetMessageLikeRequest,
  UpdateConversationData,
} from '@miniapp/shared';
import { CONVERSATION_ENTRY_MESSAGE_LIMIT, type ConversationReadPurpose } from '@miniapp/shared';
import { rememberChatLanding } from '@/lib/landing-route';
import { apiClient, ApiClientError } from './client';
import { characterSocialKeys, refreshCharacterSocial } from './character-social';

export const conversationKeys = {
  all: ['conversations'] as const,
  /**
   * 所有列表的公共前缀。改一个会话会同时影响 /chats 的全量列表和角色内的按角色列表，
   * 只失效其中一条会让另一条留着旧顺序，所以写操作一律按这个前缀失效。
   * 它刻意不覆盖 detail：那会把每个打开着的会话都重新拉一遍。
   */
  lists: ['conversations', 'list'] as const,
  list: (characterId?: string) => ['conversations', 'list', characterId ?? 'all'] as const,
  detail: (sessionId: string) => ['conversations', 'detail', sessionId] as const,
};

async function fetchConversationsList(
  characterId: string | undefined,
  signal?: AbortSignal
): Promise<ListConversationsData> {
  const search = new URLSearchParams();
  if (characterId) search.set('character_id', characterId);
  const query = search.toString();
  const data = await apiClient<ListConversationsData>(
    `/api/v1/conversations${query ? `?${query}` : ''}`,
    { signal }
  );
  // 全量列表已滤掉一句没发的会话，total 就是「有没有对话记录」，用来决定下次打开落在哪页。
  if (!characterId) rememberChatLanding(data.total > 0);
  return data;
}

/**
 * 仅用于 Telegram 端 /chats 冷启动时与 /api/auth/session 并行预热会话列表：
 * Telegram 请求走每请求签名的 X-Init-Data，不会触发 Web 401 登出态，且 UI 仍受 ProductAuthGate 门控。
 */
export function prefetchConversationsList(queryClient: QueryClient): Promise<void> {
  return queryClient.prefetchQuery({
    queryKey: conversationKeys.list(undefined),
    queryFn: ({ signal }) => fetchConversationsList(undefined, signal),
    staleTime: 60_000,
  });
}

/** 某个角色下的会话列表；不传 characterId 则是跨角色的全部会话 */
export function useConversationsQuery(characterId: string | undefined, enabled = true) {
  return useQuery<ListConversationsData>({
    queryKey: conversationKeys.list(characterId),
    enabled,
    queryFn: ({ signal }) => fetchConversationsList(characterId, signal),
    // 大厅「聊过」标记可稍旧；拉长鲜活期减少与列表/进聊争槽。
    staleTime: 60_000,
  });
}

/**
 * 单个会话的消息。
 *
 * 这里是落库态的唯一真相：流式期间的临时文本由 use-conversation-turn 用组件 state 叠在它之上，
 * 不写进缓存——逐帧 setQueryData 会让所有订阅方重渲染，且流被中断后
 * 缓存里会留下一条永远不会收口的假消息。
 */
export function conversationDetailQueryOptions(
  sessionId: string | undefined,
  createdData?: GetConversationData
) {
  return queryOptions<GetConversationData>({
    queryKey: conversationKeys.detail(sessionId ?? ''),
    enabled: Boolean(sessionId),
    queryFn: async ({ signal, client }) => {
      if (!sessionId) throw new Error('session id is required');
      const cached = client.getQueryData<GetConversationData>(conversationKeys.detail(sessionId));
      const purpose = !cached
        ? 'entry'
        : cached.messages.some((message) => message.status === 'streaming')
          ? 'poll'
          : 'refresh';
      const data = await fetchConversationDetail(sessionId, 10_000, signal, purpose);
      // 新用户发完第一句后详情会重拉；这里记下，下次打开就直接进对话，不必等再看一次列表。
      if (data.session.message_count > 0) rememberChatLanding(true);
      return data;
    },
    // Query-key changes also fetch stale data; refetchOnMount:false alone cannot prevent
    // the duplicate GET after creation. Exempt only the exact confirmed cache object.
    staleTime: (query) =>
      createdData?.session.id === sessionId &&
      query.state.status === 'success' &&
      query.state.data === createdData
        ? Infinity
        : 0,
    // 库里还有一条没收口的 assistant 消息时轮询到它收口为止。
    // 断流或另一端生成后仍以服务端终态为准；不能把浏览器 abort 当成取消成功。
    refetchInterval: (query) =>
      query.state.data?.messages.some((message) => message.status === 'streaming') ? 1_500 : false,
  });
}

export function useConversationQuery(
  sessionId: string | undefined,
  createdSessionId: string | null = null
) {
  const client = useQueryClient();
  const entry = useRef<{ id: string | null; data?: GetConversationData }>({ id: null });
  const [settledCreationId, setSettledCreationId] = useState<string | null>(null);
  if (entry.current.id !== createdSessionId) {
    entry.current = {
      id: createdSessionId,
      data: createdSessionId
        ? client.getQueryData(conversationKeys.detail(createdSessionId))
        : undefined,
    };
  }
  // Selecting another conversation consumes the exemption; returning must read current truth.
  if (sessionId !== createdSessionId) entry.current.data = undefined;
  const query = useQuery(
    conversationDetailQueryOptions(
      sessionId,
      settledCreationId === createdSessionId ? undefined : entry.current.data
    )
  );
  useEffect(() => {
    if (!createdSessionId || sessionId !== createdSessionId || !entry.current.data) return;
    // Changing freshness on the same enabled key does not fetch again. Consume after
    // the first subscription so foreground/focus can still refresh an unchanged empty chat.
    entry.current.data = undefined;
    setSettledCreationId(createdSessionId);
  }, [createdSessionId, sessionId]);
  return query;
}

/** 有限等待，供详情 query 与取消前精确定位当前 revision 复用。 */
export function fetchConversationDetail(
  sessionId: string,
  timeoutMs = 10_000,
  signal?: AbortSignal,
  purpose: ConversationReadPurpose = 'refresh'
): Promise<GetConversationData> {
  // 用 timeoutMs 而不是 AbortSignal.timeout：超时走 RequestTimeoutError，
  // apiClient 才能对 GET 做最多 1 次传输层重试（调用方 abort 仍不重试）。
  const query = new URLSearchParams({
    limit: String(CONVERSATION_ENTRY_MESSAGE_LIMIT),
    read_purpose: purpose,
  });
  return apiClient<GetConversationData>(
    `/api/v1/conversations/${encodeURIComponent(sessionId)}?${query}`,
    {
      timeoutMs,
      totalTimeoutMs: timeoutMs,
      queuePriority: 'critical',
      signal,
    }
  );
}

export function useCancelConversationTurnMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    retry: false,
    mutationFn: ({
      sessionId,
      assistantMessageId,
      reason,
    }: {
      sessionId: string;
      assistantMessageId: string;
      reason?: CancelConversationTurnRequest['reason'];
    }) => {
      const body: CancelConversationTurnRequest = {
        assistant_message_id: assistantMessageId,
        reason,
      };
      return apiClient<CancelConversationTurnData>(
        `/api/v1/conversations/${encodeURIComponent(sessionId)}/cancel`,
        { method: 'POST', body: JSON.stringify(body), signal: AbortSignal.timeout(15_000) }
      );
    },
    onSuccess: (data, { sessionId }) => {
      queryClient.setQueryData<GetConversationData>(
        conversationKeys.detail(sessionId),
        (current) =>
          current
            ? {
                ...current,
                messages: current.messages.map((message) =>
                  message.id === data.message.id ? data.message : message
                ),
              }
            : current
      );
      void queryClient.invalidateQueries({ queryKey: conversationKeys.detail(sessionId) });
    },
  });
}

/** 向前翻页。只取 turn_index 小于 beforeTurnIndex 的消息 */
export function fetchConversationPage(
  sessionId: string,
  beforeTurnIndex: number,
  signal?: AbortSignal
): Promise<GetConversationData> {
  const search = new URLSearchParams({
    before_turn_index: String(beforeTurnIndex),
    read_purpose: 'older',
  });
  return apiClient<GetConversationData>(
    `/api/v1/conversations/${encodeURIComponent(sessionId)}?${search.toString()}`,
    { signal, timeoutMs: 10_000, totalTimeoutMs: 10_000, queuePriority: 'normal' }
  );
}

export function useCreateConversationMutation() {
  const queryClient = useQueryClient();

  return useMutation({
    retry: false,
    mutationFn: async (characterId: string) =>
      apiClient<CreateConversationData>('/api/v1/conversations', {
        method: 'POST',
        body: JSON.stringify({ character_id: characterId }),
        queuePriority: 'critical',
      }),
    onSuccess: (data, _characterId) => {
      // 新会话立刻可读，省掉进页面后的第一次 GET
      queryClient.setQueryData<GetConversationData>(conversationKeys.detail(data.session.id), {
        session: data.session,
        messages: data.messages,
        has_more: false,
        continuation_share: data.continuation_share,
      });
      void queryClient.invalidateQueries({ queryKey: conversationKeys.lists });
    },
  });
}

/** 分支是一个独立会话；只更新新详情与会话列表，不改写来源缓存。 */
export function useForkConversationMutation() {
  const queryClient = useQueryClient();

  return useMutation({
    retry: false,
    mutationFn: ({ sessionId, ...body }: ForkConversationRequest & { sessionId: string }) =>
      apiClient<ForkConversationData>(
        `/api/v1/conversations/${encodeURIComponent(sessionId)}/branch`,
        {
          method: 'POST',
          body: JSON.stringify(body),
          timeoutMs: 15_000,
          queuePriority: 'critical',
        }
      ),
    onSuccess: (data) => {
      queryClient.setQueryData(conversationKeys.detail(data.session.id), data);
      void queryClient.invalidateQueries({ queryKey: conversationKeys.lists });
    },
  });
}

/** 点赞属于会话内某个固定版本，不能只按轮次或来源消息复用。 */
export function applyMessageLike(messages: ChatMessage[], data: SetMessageLikeData): ChatMessage[] {
  return messages.map((message) =>
    message.session_id === data.session_id && message.id === data.message_id
      ? { ...message, liked: data.liked }
      : message
  );
}

export function useSetMessageLikeMutation() {
  const queryClient = useQueryClient();

  return useMutation({
    retry: false,
    mutationFn: ({
      sessionId,
      messageId,
      liked,
    }: SetMessageLikeRequest & { sessionId: string; messageId: string }) =>
      apiClient<SetMessageLikeData>(
        `/api/v1/conversations/${encodeURIComponent(sessionId)}/messages/${encodeURIComponent(messageId)}/like`,
        { method: 'PUT', body: JSON.stringify({ liked }), timeoutMs: 10_000 }
      ),
    onSuccess: async (data) => {
      // 停止写入前发出的详情请求，避免旧 liked 值晚到后覆盖刚确认的反馈。
      await queryClient.cancelQueries({
        queryKey: conversationKeys.detail(data.session_id),
        exact: true,
      });
      queryClient.setQueryData<GetConversationData>(
        conversationKeys.detail(data.session_id),
        (current) =>
          current ? { ...current, messages: applyMessageLike(current.messages, data) } : current
      );
      const characterId = queryClient.getQueryData<GetConversationData>(
        conversationKeys.detail(data.session_id)
      )?.session.character_id;
      if (characterId) {
        // 已保存的点赞不因次要计数刷新失败而回滚；下次进入大厅仍可重新读取。
        void refreshCharacterSocial(queryClient, characterId).catch(() =>
          queryClient.invalidateQueries({
            queryKey: characterSocialKeys.viewer(),
            predicate: (query) =>
              (query.queryKey[2] === 'social' || query.queryKey[2] === 'batch') &&
              query.queryKey.slice(3).includes(characterId),
            refetchType: 'none',
          })
        );
      }
    },
  });
}

/**
 * 重命名与置顶共用一条 PATCH。字段不传就是不改——title 的 null 已经被
 * 「恢复为当前角色名」占用，不能再兼任「不改」。
 */
export function useUpdateConversationMutation() {
  const queryClient = useQueryClient();

  return useMutation({
    /** title 传 null 表示恢复为当前绑定角色的 name */
    mutationFn: async (input: {
      sessionId: string;
      title?: string | null;
      pinned?: boolean;
      /** 移到分组；null = 移出分组 */
      folder_id?: string | null;
    }) => {
      const { sessionId, ...patch } = input;
      return apiClient<UpdateConversationData>(
        `/api/v1/conversations/${encodeURIComponent(sessionId)}`,
        { method: 'PATCH', body: JSON.stringify(patch) }
      );
    },
    onSuccess: (data) => {
      void queryClient.invalidateQueries({ queryKey: conversationKeys.lists });
      void queryClient.invalidateQueries({
        queryKey: conversationKeys.detail(data.session.id),
      });
    },
  });
}

export function useDeleteConversationMutation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (sessionId: string) =>
      apiClient<DeleteConversationData>(`/api/v1/conversations/${encodeURIComponent(sessionId)}`, {
        method: 'DELETE',
      }),
    onSuccess: (data) => {
      queryClient.removeQueries({ queryKey: conversationKeys.detail(data.id) });
      void queryClient.invalidateQueries({ queryKey: conversationKeys.lists });
    },
  });
}

/** 顶栏和跨角色历史列表的紧凑标题长度；角色内抽屉单独布局完整名称。 */
export const SESSION_TITLE_DISPLAY_LENGTH = 7;
const DEFAULT_DISPLAY_TITLE = '新的对话';

/**
 * 会话标题展示：优先用已存 title，缺省时用 fallback（通常是角色名）。
 * 一律截到 SESSION_TITLE_DISPLAY_LENGTH 个字符；不再用消息预览当标题。
 */
export function resolveSessionTitle(
  title: string | null | undefined,
  fallback?: string | null
): string {
  const source = title?.trim() || fallback?.trim() || DEFAULT_DISPLAY_TITLE;
  const chars = Array.from(source);
  if (chars.length <= SESSION_TITLE_DISPLAY_LENGTH) return source;
  return chars.slice(0, SESSION_TITLE_DISPLAY_LENGTH).join('');
}

/** 只有重新生成过的回复才有别的版本；换一次重新生成就是新的一条，读到的不会过期 */
export function useReplyVersionsQuery(message: ChatMessage) {
  const { id, session_id: sessionId, revision, status, inherited } = message;
  return useQuery({
    queryKey: ['conversations', 'versions', sessionId, id] as const,
    queryFn: ({ signal }) =>
      apiClient<GetReplyVersionsData>(
        `/api/v1/conversations/${encodeURIComponent(sessionId)}/messages/${encodeURIComponent(id)}/versions`,
        { signal, timeoutMs: 10_000 }
      ),
    enabled: revision > 0 && status !== 'streaming' && !inherited && !id.startsWith('local:'),
    staleTime: Infinity,
  });
}

/** Targeted update preserves loaded history and scroll position; no eager detail refetch. */
export function useChangeChatMessageMutation() {
  const client = useQueryClient();
  return useMutation({
    retry: false,
    mutationFn: async ({
      message,
      body,
    }: {
      message: ChatMessage;
      body: ChangeChatMessageRequest;
    }) => {
      const historyId = message.role === 'user' ? message.id.replace(/:user$/, '') : message.id;
      await client.cancelQueries({ queryKey: conversationKeys.detail(message.session_id) });
      return apiClient<ChangeChatMessageData>(
        `/api/v1/conversations/${encodeURIComponent(message.session_id)}/messages/${encodeURIComponent(historyId)}`,
        {
          method: 'PATCH',
          body: JSON.stringify(body),
          timeoutMs: 10_000,
        }
      );
    },
    onError: (error, { message }) => {
      if (
        error instanceof ApiClientError &&
        (error.code === 'message_change_conflict' || error.code === 'message_change_not_allowed')
      )
        void client.invalidateQueries({ queryKey: conversationKeys.detail(message.session_id) });
    },
    onSuccess: (data, { message, body }) => {
      const trims = body.action === 'edit' && body.delete_following;
      client.setQueryData<GetConversationData>(
        conversationKeys.detail(data.session_id),
        (current) =>
          current
            ? {
                ...current,
                messages: current.messages.map((item) =>
                  item.id === message.id
                    ? {
                        ...item,
                        content: data.content,
                        deleted: data.deleted,
                        edit_version: data.edit_version,
                      }
                    : trims && item.turn_index > message.turn_index
                      ? { ...item, deleted: true }
                      : item
                ),
              }
            : current
      );
      void client.invalidateQueries({ queryKey: conversationKeys.lists });
      // 刚写完、还没同步进缓存的那几条上面标不到，重新取一次
      if (trims)
        void client.invalidateQueries({ queryKey: conversationKeys.detail(data.session_id) });
    },
  });
}
