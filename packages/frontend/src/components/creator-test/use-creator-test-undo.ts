'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { ChatMessage } from '@miniapp/shared';
import { useChangeChatMessageMutation } from '@/lib/api/conversations';

const UNDO_WINDOW_MS = 4_000;

type Pending =
  | { kind: 'clear'; text: string }
  | { kind: 'delete'; text: string; turn: number; messages: ChatMessage[] };

export interface CreatorTestToast {
  text: string;
  undo: boolean;
}

/** 这一轮里还在的、已落库的消息；先删 TA 的回复：中途失败时留下「我说了、TA 没回」，比反过来好懂。 */
function roundMessages(message: ChatMessage, all: ChatMessage[]): ChatMessage[] {
  return all
    .filter(
      (item) =>
        item.turn_index === message.turn_index &&
        !item.deleted &&
        !item.id.startsWith('local:') &&
        item.status !== 'streaming'
    )
    .sort((a, b) => (a.role === b.role ? 0 : a.role === 'assistant' ? -1 : 1));
}

/**
 * 清空、删一轮都先只在界面上消失，4 秒内可撤销，过了（或要发下一句、离开页面）才真的提交。
 * 同一时间只留一个可撤销的动作：再做下一个时，上一个立刻提交。
 */
export function useCreatorTestUndo({
  restart,
  onError,
}: {
  restart: () => Promise<void>;
  onError: (text: string) => void;
}) {
  const change = useChangeChatMessageMutation();
  const [pending, setPending] = useState<Pending | null>(null);
  const [toast, setToast] = useState<CreatorTestToast | null>(null);
  const pendingRef = useRef<Pending | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const toastTimer = useRef<number | undefined>(undefined);
  const latest = useRef({ restart, onError, change });
  latest.current = { restart, onError, change };

  const showToast = useCallback((next: CreatorTestToast | null) => {
    window.clearTimeout(toastTimer.current);
    setToast(next);
    if (next)
      toastTimer.current = window.setTimeout(
        () => setToast(null),
        next.undo ? UNDO_WINDOW_MS : 1_800
      );
  }, []);

  const commit = useCallback(async (action: Pending): Promise<boolean> => {
    const { restart: runRestart, onError: report, change: mutation } = latest.current;
    try {
      if (action.kind === 'clear') await runRestart();
      else
        for (const message of action.messages)
          await mutation.mutateAsync({
            message,
            body: {
              action: 'delete',
              role: message.role,
              expected_version: message.edit_version ?? 0,
            },
          });
      return true;
    } catch {
      report(action.kind === 'clear' ? '没清空成功，再试一次' : '这一轮没删掉，再试一次');
      return false;
    } finally {
      // 提交完再放开：删除结果已写回会话缓存，这一轮不会先闪回来
      if (pendingRef.current === action) {
        pendingRef.current = null;
        setPending(null);
      }
    }
  }, []);

  /** 立刻提交还没过撤销期的动作（发下一句前、离开前）；没有要提交的也算成功。 */
  const flush = useCallback(async (): Promise<boolean> => {
    const action = pendingRef.current;
    if (!action) return true;
    window.clearTimeout(timer.current);
    showToast(null);
    return commit(action);
  }, [commit, showToast]);

  const begin = useCallback(
    (action: Pending) => {
      const previous = pendingRef.current;
      window.clearTimeout(timer.current);
      if (previous) void commit(previous);
      pendingRef.current = action;
      setPending(action);
      showToast({ text: action.text, undo: true });
      timer.current = window.setTimeout(() => void commit(action), UNDO_WINDOW_MS);
    },
    [commit, showToast]
  );

  const undo = useCallback(() => {
    window.clearTimeout(timer.current);
    pendingRef.current = null;
    setPending(null);
    showToast(null);
  }, [showToast]);

  const clear = useCallback((text = '已清空') => begin({ kind: 'clear', text }), [begin]);

  const deleteRound = useCallback(
    (message: ChatMessage, all: ChatMessage[]) => {
      const messages = roundMessages(message, all);
      if (messages.length > 0)
        begin({ kind: 'delete', text: '已删除这一轮', turn: message.turn_index, messages });
    },
    [begin]
  );

  // 离开页面：没撤销的照常提交
  useEffect(
    () => () => {
      window.clearTimeout(timer.current);
      window.clearTimeout(toastTimer.current);
      const action = pendingRef.current;
      if (action) void commit(action);
    },
    [commit]
  );

  return {
    clearing: pending?.kind === 'clear',
    hiddenTurn: pending?.kind === 'delete' ? pending.turn : null,
    toast,
    showToast,
    clear,
    deleteRound,
    undo,
    flush,
  };
}
