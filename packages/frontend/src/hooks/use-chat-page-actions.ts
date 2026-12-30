'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { TEXT_POSTPROCESS_LIMITS, type ChatMessage } from '@miniapp/shared';
import type { ReplyChoicePayload } from '@miniapp/reply-renderer';
import { MAX_USER_INPUT_LENGTH } from '@/components/chat/chat-composer';
import { useTelegramBackButton } from '@/lib/telegram';
import { useBackgroundReplyStore } from '@/stores/background-reply-store';
import { tryInterceptChatBack } from './use-exit-card-relay';
import {
  emptyChoiceLock,
  markChoiceAwaitingConfirmation,
  settleChoiceLock,
  tryAdoptChoice,
  type ChoiceLockState,
} from '@/lib/text-postprocess/choice-gate';
import type { useChatEntry } from './use-chat-entry';
import type { useConversationBranch } from './use-conversation-branch';
import type { useChatPreferenceGuard } from './use-chat-preference-guard';

export function useChatBack(
  entry: ReturnType<typeof useChatEntry>,
  branch: ReturnType<typeof useConversationBranch>
) {
  const router = useRouter();
  const { characterPanel, setCharacterPanel, session, activeSessionId } = entry;
  const { leaveView } = branch;
  const goBack = useCallback(() => {
    if (characterPanel) {
      setCharacterPanel(null);
      return;
    }
    const proceedBack = () => {
      leaveView();
      // 后台回复胶囊按"按返回那一刻"判断是否还在写（新页面加载期间回复可能刚好写完）
      if (activeSessionId) useBackgroundReplyStore.getState().noteLeaving(activeSessionId);
      router.push(session.backHref, { scroll: false });
    };
    if (tryInterceptChatBack(proceedBack)) return; // [EXP: stage3-2026-12-29-exit-card-relay]
    proceedBack();
  }, [activeSessionId, characterPanel, setCharacterPanel, leaveView, router, session.backHref]);
  useTelegramBackButton(goBack);
  return goBack;
}

interface ChoicesInput {
  sessionId: string | null;
  messages: ChatMessage[];
  generating: boolean;
  creatingBranch: boolean;
  editingMessage: boolean;
  serverBusy: boolean;
  sessionReady: boolean;
  refreshing: boolean;
  querySettled: boolean;
  dataUpdatedAt: number;
  guard: ReturnType<typeof useChatPreferenceGuard>;
}

export function useChatChoices(input: ChoicesInput) {
  const {
    sessionId,
    messages,
    generating,
    creatingBranch,
    editingMessage,
    serverBusy,
    sessionReady,
    refreshing,
    querySettled,
    dataUpdatedAt,
    guard,
  } = input;
  const { runTurn } = guard;
  const messagesRef = useRef(messages);
  messagesRef.current = messages;
  const lockRef = useRef<ChoiceLockState>(emptyChoiceLock());
  const [lock, setLock] = useState<ChoiceLockState>(emptyChoiceLock());
  const gates = useMemo(
    () => ({
      generating: generating || creatingBranch || editingMessage,
      serverBusy,
      sessionReady,
    }),
    [generating, creatingBranch, editingMessage, serverBusy, sessionReady]
  );
  const commit = useCallback((next: ChoiceLockState) => {
    lockRef.current = next;
    setLock(next);
  }, []);
  useEffect(() => {
    commit(emptyChoiceLock());
  }, [sessionId, commit]);
  useEffect(() => {
    const next = settleChoiceLock(lockRef.current, {
      messages,
      refreshing: generating || refreshing,
      querySettled,
      dataUpdatedAt,
    });
    if (next !== lockRef.current) commit(next);
  }, [sessionId, commit, messages, generating, refreshing, querySettled, dataUpdatedAt, lock]);
  const latestRef = useRef({ creatingBranch, runTurn, gates, dataUpdatedAt });
  latestRef.current = { creatingBranch, runTurn, gates, dataUpdatedAt };
  // 易变依赖收进 ref，确保 handleChoice 引用跨整场会话恒定，不因 dataUpdatedAt / generating 变化击穿全部气泡 memo。
  const handleChoice = useCallback(
    (message: ChatMessage, choice: ReplyChoicePayload) => {
      const latest = latestRef.current;
      if (latest.creatingBranch) return;
      const adopted = tryAdoptChoice(lockRef.current, {
        message,
        messages: messagesRef.current,
        text: choice.text,
        gates: latest.gates,
        maxLength: Math.min(MAX_USER_INPUT_LENGTH, TEXT_POSTPROCESS_LIMITS.maxOptionUnits),
        baselineUpdatedAt: latest.dataUpdatedAt,
      });
      if (!adopted.text) return;
      // Occupy synchronously: another click in this event turn must see the lock.
      commit(adopted.state);
      void latest.runTurn({ mode: 'send', content: adopted.text }).finally(() => {
        const next = markChoiceAwaitingConfirmation(lockRef.current);
        if (next !== lockRef.current) commit(next);
      });
    },
    [commit]
  );
  return { lock, gates, handleChoice };
}
