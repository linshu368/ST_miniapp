'use client';

import { useCallback, useEffect, useRef } from 'react';
import { create } from 'zustand';
import { CHAT_IMAGE_INTRO_FROM_TURN, type ChatMessage } from '@miniapp/shared';
import { getChatReplyPresentation } from '@/components/chat/chat-reply-presentation';
import { useChatImageConfigQuery, useRecordImageIntro } from '@/lib/api/chat-image';

/**
 * 刚写完、正带着引导的那条回复。单独放一个小 store：只有这条的 footer 订阅得到变化，
 * 历史气泡不跟着重渲染；列表把这一行卸载再挂回来，卡片也还在。
 */
const useIntroReply = create<{ messageId: string | null; card: boolean }>(() => ({
  messageId: null,
  card: false,
}));

const canIntroduce = (message: ChatMessage) =>
  !message.inherited &&
  message.turn_index >= CHAT_IMAGE_INTRO_FROM_TURN &&
  getChatReplyPresentation(message) === 'complete';

/** 聊天页挂一次。只数这次打开后新写完的回复；进来翻看旧对话不算，也不弹卡。 */
export function useTrackImageIntro(input: {
  canDraw: boolean;
  sessionId: string | null;
  generating: boolean;
  lastMessage: ChatMessage | undefined;
  /** 纯净模式看不到按钮，不能算看过 */
  pure: boolean;
}) {
  const { canDraw, sessionId, generating, lastMessage, pure } = input;
  const intro = useChatImageConfigQuery(false).data?.intro;
  const record = useRecordImageIntro();
  const justWritten = useRef(false);

  useEffect(() => {
    justWritten.current = false;
    useIntroReply.setState({ messageId: null, card: false });
  }, [sessionId]);

  useEffect(() => {
    if (generating) {
      justWritten.current = true;
      return;
    }
    if (!justWritten.current || pure || !canDraw || !intro) return;
    if (!lastMessage || !canIntroduce(lastMessage)) return;
    justWritten.current = false;
    useIntroReply.setState({ messageId: lastMessage.id, card: intro.seen_replies === 0 });
    record('seen');
  }, [generating, pure, canDraw, intro, lastMessage, record]);
}

/** 最新一条回复的 footer 用：按钮要不要带字、要不要递卡片。 */
export function useImageIntro(message: ChatMessage) {
  const config = useChatImageConfigQuery(false).data;
  const current = useIntroReply((state) => state.messageId === message.id);
  const card = useIntroReply((state) => state.messageId === message.id && state.card);
  const record = useRecordImageIntro();
  // 免费张用掉（包括正在画）就退场，不看还剩几条
  const free = config?.next_billing.billing_mode === 'free_trial';
  const hideCard = useCallback(() => useIntroReply.setState({ card: false }), []);
  const dismiss = useCallback(() => {
    useIntroReply.setState({ messageId: null, card: false });
    record('dismissed');
  }, [record]);
  return {
    // 看够的那一条自己还带字，下一条才变回去
    labelled: free && canIntroduce(message) && (current || Boolean(config?.intro)),
    card: free && card,
    hideCard,
    dismiss,
  };
}
