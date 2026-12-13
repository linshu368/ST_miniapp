'use client';

import { useEffect, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { productSessionKey } from '@/lib/api/auth';
import { useLoginSheet } from '@/lib/auth/login-sheet';
import { guestChatExhausted, useHasGuestChat, useIsGuest } from '@/lib/auth/session';
import { savePendingGuestSend, takePendingGuestSend } from '@/lib/auth/guest-pending-send';

/**
 * 聊天页里 Web 游客的 5 轮额度（规则见后端 guest-limit.ts，服务端 403 为准）：
 * - 聊满后点发送不发请求，这句存起来、弹只能注册的抽屉，输入框里的字保留；
 * - 每轮结束重读一次会话，拿到服务端算的已用轮数；
 * - 注册/登录整页刷新回来、已是账号时，把存起来的那句在同一对话里自动发出一次。
 */
export function useGuestChatLimit(input: {
  characterId: string;
  sessionId: string | null;
  sessionReady: boolean;
  generating: boolean;
  send: (content: string) => void;
}) {
  const { characterId, sessionId, sessionReady, generating, send } = input;
  const guestChat = useHasGuestChat();
  const guest = useIsGuest();
  const queryClient = useQueryClient();

  const wasGenerating = useRef(false);
  useEffect(() => {
    if (wasGenerating.current && !generating && guestChat)
      void queryClient.invalidateQueries({ queryKey: productSessionKey });
    wasGenerating.current = generating;
  }, [generating, guestChat, queryClient]);

  const resumed = useRef(false);
  useEffect(() => {
    if (resumed.current || guest || !sessionReady || !sessionId) return;
    resumed.current = true;
    const content = takePendingGuestSend(characterId, sessionId);
    if (content) send(content);
  }, [guest, sessionReady, sessionId, characterId, send]);

  /** 返回 true 表示被拦下（调用方不要清空输入框，也不要发）。 */
  const interceptSend = (content: string): boolean => {
    if (!guestChat || !guestChatExhausted()) return false;
    savePendingGuestSend({ characterId, sessionId, content });
    useLoginSheet.getState().open('chat-limit');
    return true;
  };

  return { guestChat, interceptSend };
}

/** 服务端明确拒绝、本轮没入库的错误码：输入要放回输入框。 */
export const UNACCEPTED_TURN_CODES = new Set([
  'VIP_REQUIRED',
  'MAIN_CREDITS_INSUFFICIENT',
  'TOTAL_CREDITS_INSUFFICIENT',
  'session_not_found',
  'character_not_found',
  'session_busy',
  'regenerate_not_allowed',
  'guest_turn_limit',
  'guest_chat_unavailable',
  'creator_test_round_limit',
  'creator_test_unavailable',
  'creator_test_not_allowed',
]);

/**
 * 服务端拒了游客这一轮（聊满 / 免费模型暂不可用）：存下这句、弹注册抽屉。
 * 本地额度可能还没刷新到，所以前端拦不住的这里兜底。
 */
export function rejectGuestTurn(
  error: { code?: string; message: string },
  content: string | undefined,
  ctx: {
    characterId: string;
    sessionId: string | null | undefined;
    setStreamError: (message: string) => void;
  }
): void {
  if (content)
    savePendingGuestSend({
      characterId: ctx.characterId,
      sessionId: ctx.sessionId ?? null,
      content,
    });
  if (error.code === 'guest_chat_unavailable') {
    ctx.setStreamError(error.message);
    useLoginSheet.getState().open('feature');
    return;
  }
  useLoginSheet.getState().open('chat-limit');
}
