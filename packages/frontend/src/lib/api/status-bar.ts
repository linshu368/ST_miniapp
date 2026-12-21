'use client';

import { useRef } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  CharacterDraft,
  CharacterStatusBarData,
  ConversationStatusData,
  ConversationStatusRefreshData,
  CreatorStatusBarDescribeData,
  MemoryRequestData,
  CreatorStatusBarTemplateData,
  PlayerStatusBarAiData,
  PlayerStatusBarAiRequest,
  StatusBarItem,
  StatusBarTemplate,
} from '@miniapp/shared';
import { apiClient } from './client';
import { paymentKeys } from './payment';

export const statusBarKeys = {
  all: ['status-bar'] as const,
  conversation: (sessionId: string) => [...statusBarKeys.all, 'conversation', sessionId] as const,
  character: (characterId: string) => [...statusBarKeys.all, 'character', characterId] as const,
};

const conversationUrl = (sessionId: string, suffix = '') =>
  `/api/conversations/${encodeURIComponent(sessionId)}/status${suffix}`;
const characterUrl = (characterId: string) =>
  `/api/characters/${encodeURIComponent(characterId)}/status-bar`;

const STATUS_POLL_STEPS_MS = [2_000, 3_000, 4_000, 5_000] as const;
const STATUS_POLL_MAX_DURATION_MS = 90_000;

/** 状态面板数据（含记忆栏）。后台自动更新时按 2s→3s→4s→5s 阶梯退避轮询，最长 90s 封顶防死循环。 */
export function useConversationStatusQuery(sessionId: string | null, enabled = true) {
  const pollStateRef = useRef<{ sessionId: string | null; startedAt: number; count: number }>({
    sessionId: null,
    startedAt: 0,
    count: 0,
  });
  return useQuery<ConversationStatusData>({
    queryKey: statusBarKeys.conversation(sessionId ?? 'none'),
    enabled: enabled && Boolean(sessionId),
    queryFn: ({ signal }) =>
      apiClient<ConversationStatusData>(conversationUrl(sessionId!), {
        signal,
        queuePriority: 'background',
      }),
    staleTime: 30_000,
    refetchInterval: (query) => {
      const updating = Boolean(query.state.data?.updating || query.state.data?.memory?.updating);
      if (!updating) {
        pollStateRef.current = { sessionId, startedAt: 0, count: 0 };
        return false;
      }
      const now = Date.now();
      const state = pollStateRef.current;
      if (state.sessionId !== sessionId || state.startedAt === 0) {
        pollStateRef.current = { sessionId, startedAt: now, count: 1 };
        return STATUS_POLL_STEPS_MS[0];
      }
      if (now - state.startedAt >= STATUS_POLL_MAX_DURATION_MS) return false;
      const stepIndex = Math.min(state.count, STATUS_POLL_STEPS_MS.length - 1);
      state.count += 1;
      return STATUS_POLL_STEPS_MS[stepIndex]!;
    },
  });
}

/** 立即更新：状态和记忆一起；任一处有更新才扣星尘。服务端返回更新后的完整数据和记忆检查的结果。 */
export function useRefreshConversationStatusMutation(sessionId: string | null) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () =>
      apiClient<ConversationStatusRefreshData>(conversationUrl(sessionId!, '/refresh'), {
        method: 'POST',
        timeoutMs: 70_000,
      }),
    onSuccess: (data) => {
      if (sessionId) queryClient.setQueryData(statusBarKeys.conversation(sessionId), data);
      // 可能扣了星尘：钱包与明细下次打开时重新读
      void queryClient.invalidateQueries({ queryKey: paymentKeys.wallet() });
    },
  });
}

/** 玩家对这张卡记忆栏的要求；null 清空。保存后面板里那一行跟着变。 */
export function useSaveMemoryRequestMutation(sessionId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (request: string | null) =>
      apiClient<MemoryRequestData>(
        `/api/conversations/${encodeURIComponent(sessionId)}/memory-request`,
        { method: 'PUT', body: JSON.stringify({ request }) }
      ),
    onSuccess: ({ request }) => {
      queryClient.setQueryData<ConversationStatusData>(
        statusBarKeys.conversation(sessionId),
        (data) => (data ? { ...data, memory: { ...data.memory, request } } : data)
      );
    },
  });
}

export function useUndoConversationStatusMutation(sessionId: string | null) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () =>
      apiClient<ConversationStatusData>(conversationUrl(sessionId!, '/undo'), { method: 'POST' }),
    onSuccess: (data) => {
      if (sessionId) queryClient.setQueryData(statusBarKeys.conversation(sessionId), data);
    },
  });
}

/** 工具箱：这张卡对这个玩家生效的状态栏（改过的或作者的）。 */
export function useCharacterStatusBarQuery(characterId: string, enabled = true) {
  return useQuery<CharacterStatusBarData>({
    queryKey: statusBarKeys.character(characterId),
    enabled,
    queryFn: ({ signal }) =>
      apiClient<CharacterStatusBarData>(characterUrl(characterId), {
        signal,
        queuePriority: 'background',
      }),
    staleTime: 60_000,
  });
}

/**
 * 保存或恢复（template=null）后，聊天面板用的数据也要跟着刷新。
 * 工具箱里改完就存、不锁编辑区，连改几下会连发；同一张卡按顺序写，后到的才是最终版本。
 */
export function useSaveCharacterStatusBarMutation(characterId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    scope: { id: `character-status-bar:${characterId}` },
    mutationFn: (template: StatusBarTemplate | null) =>
      template
        ? apiClient<CharacterStatusBarData>(characterUrl(characterId), {
            method: 'PUT',
            body: JSON.stringify({ template }),
          })
        : apiClient<CharacterStatusBarData>(characterUrl(characterId), { method: 'DELETE' }),
    onSuccess: (data) => {
      queryClient.setQueryData(statusBarKeys.character(characterId), data);
      void queryClient.invalidateQueries({ queryKey: [...statusBarKeys.all, 'conversation'] });
    },
  });
}

// ── 状态栏 AI（创作者建卡、玩家工具箱） ─────────────────────────────────────

/** 后端每次调模型最多 120 秒，建卡页最多 2 次、玩家最多 3 次；共用一个值，按 3 次等够再报失败。 */
const AI_TIMEOUT_MS = 380_000;

export function useCreatorStatusBarAi() {
  const generate = useMutation({
    mutationFn: (input: { draft: CharacterDraft; direction?: string }) =>
      apiClient<CreatorStatusBarTemplateData>('/api/creator/status-bar/generate', {
        method: 'POST',
        body: JSON.stringify(input),
        timeoutMs: AI_TIMEOUT_MS,
      }),
  });
  const describe = useMutation({
    mutationFn: (input: {
      draft: CharacterDraft;
      item: StatusBarItem;
      template?: StatusBarTemplate;
    }) =>
      apiClient<CreatorStatusBarDescribeData>('/api/creator/status-bar/describe', {
        method: 'POST',
        body: JSON.stringify(input),
        timeoutMs: AI_TIMEOUT_MS,
      }),
  });
  const complete = useMutation({
    mutationFn: (input: { draft: CharacterDraft; template: StatusBarTemplate }) =>
      apiClient<CreatorStatusBarTemplateData>('/api/creator/status-bar/complete', {
        method: 'POST',
        body: JSON.stringify(input),
        timeoutMs: AI_TIMEOUT_MS,
      }),
  });
  const edit = useMutation({
    mutationFn: (input: {
      draft: CharacterDraft;
      template: StatusBarTemplate;
      instruction: string;
    }) =>
      apiClient<CreatorStatusBarTemplateData>('/api/creator/status-bar/edit', {
        method: 'POST',
        body: JSON.stringify(input),
        timeoutMs: AI_TIMEOUT_MS,
      }),
  });
  return { generate, describe, complete, edit };
}

/**
 * 玩家在工具箱里让 AI 帮忙（按方向生成 / 按方向改 / 帮写一项说明）。只回结果不保存，
 * 玩家确认后照常走保存；角色资料由后端按卡读取。
 */
export function usePlayerStatusBarAi(characterId: string) {
  return useMutation({
    mutationFn: (input: PlayerStatusBarAiRequest) =>
      apiClient<PlayerStatusBarAiData>(`${characterUrl(characterId)}/ai`, {
        method: 'POST',
        body: JSON.stringify(input),
        timeoutMs: AI_TIMEOUT_MS,
      }),
  });
}
