'use client';

import { useCallback, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import type { ChatReplyImage } from '@miniapp/shared';
import {
  toReplyImageMap,
  useChatImageConfigQuery,
  useChooseReplyImageMutation,
  useDrawReplyImageMutation,
  useSessionImagesQuery,
} from '@/lib/api/chat-image';
import { useFeature } from '@/lib/policy/use-feature';
import { redirectToRechargeFromError } from '@/lib/recharge-redirect';

const START_ERRORS: Record<string, string> = {
  CONFLICT: '这条回复正在画',
  CHAT_IMAGE_BUSY: '已经有几张在画了，等画好再来',
  CHAT_IMAGE_UNAVAILABLE: '画图暂时用不了',
};

/**
 * 角色回复下面的画图。画图在后台进行，这里不碰输入框和发送：
 * 点了只是让那条回复的图标转起来，画好后图出现在它下面。
 */
export function useChatImage(options: {
  sessionId: string | null;
  /** 首屏和正文都好了再读，不和进入对话抢网络 */
  ready: boolean;
  /** 游客没有这个功能（接口也不放行） */
  guest: boolean;
  returnTo: string;
  onError: (message: string) => void;
}) {
  const { sessionId, guest } = options;
  const router = useRouter();
  const feature = useFeature('chat.image');
  const enabled = options.ready && !guest;
  const config = useChatImageConfigQuery(enabled && feature.enabled);
  // 功能关了也读：已经画好的图还要看得到
  const records = useSessionImagesQuery(sessionId, enabled);
  const { mutateAsync } = useDrawReplyImageMutation();
  const { mutate: choose } = useChooseReplyImageMutation();
  const [submitting, setSubmitting] = useState<ReadonlySet<string>>(() => new Set());
  const inFlight = useRef(new Set<string>());
  const [viewing, setViewing] = useState<string | null>(null);
  const byMessage = useMemo(() => toReplyImageMap(records.data), [records.data]);

  // 易变的值收进 ref，draw 的引用才不会随流式输出变，历史气泡不用跟着重渲染
  const latest = useRef({ ...options, byMessage, router });
  latest.current = { ...options, byMessage, router };

  const draw = useCallback(
    (
      messageId: string,
      /** 大图页里画：从正在看的那张改，出错也显示在大图页里（对话页的提示被盖住了） */
      edit?: { baseImageId: string; customText?: string; onError: (message: string) => void }
    ) => {
      const { sessionId: sid, byMessage: states } = latest.current;
      const state = states.get(messageId);
      if (!sid || inFlight.current.has(messageId) || state?.pending) return;
      const baseImageId = edit?.baseImageId ?? state?.image?.id;
      inFlight.current.add(messageId);
      setSubmitting(new Set(inFlight.current));
      // 几条回复可以同时画；mutate 的单次回调只认最后一次调用，所以用各自的 Promise
      mutateAsync({
        sessionId: sid,
        messageId,
        request: {
          ...(edit?.customText ? { custom_text: edit.customText } : {}),
          ...(baseImageId ? { base_image_id: baseImageId } : {}),
        },
      })
        .catch((error: unknown) => {
          const now = latest.current;
          if (now.sessionId !== sid) return;
          if (redirectToRechargeFromError(now.router, error, now.returnTo)) {
            setViewing(null);
            return;
          }
          const code = (error as { code?: string }).code ?? '';
          // 不能画的原因会跟着列表显示在那条回复下面，不再另外弹一句
          if (code !== 'CHAT_IMAGE_REFUSED')
            (edit?.onError ?? now.onError)(START_ERRORS[code] ?? '没能开始画，请再试一次');
        })
        .finally(() => {
          inFlight.current.delete(messageId);
          setSubmitting(new Set(inFlight.current));
        });
    },
    [mutateAsync]
  );

  /** 回复下面改成显示这一张 */
  const show = useCallback(
    (messageId: string, image: ChatReplyImage) => {
      const { sessionId: sid } = latest.current;
      if (sid) choose({ sessionId: sid, messageId, image });
    },
    [choose]
  );

  const { refetch } = records;
  const reloaded = useRef(new Set<string>());
  /** 签名地址过期等原因加载不出来：换一次新地址，同一个地址只换一次 */
  const reload = useCallback(
    (url: string) => {
      if (reloaded.current.has(url)) return;
      reloaded.current.add(url);
      void refetch();
    },
    [refetch]
  );

  return {
    /** 能不能画新的；false 时只显示已经画好的图 */
    canDraw: enabled && feature.enabled && config.data?.enabled === true,
    billing: config.data?.next_billing,
    billingRefreshing: config.isFetching,
    billingFailed: config.isError,
    byMessage,
    submitting,
    sessionId,
    draw,
    show,
    reload,
    viewing,
    view: setViewing,
  };
}

export type ChatImageModel = ReturnType<typeof useChatImage>;
