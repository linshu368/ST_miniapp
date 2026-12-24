'use client';

import { useCallback, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  toVoiceMap,
  useGenerateVoiceMutation,
  useSessionVoiceQuery,
  useVoiceConfigQuery,
} from '@/lib/api/voice';
import { useFeature } from '@/lib/policy/use-feature';
import { redirectToRechargeFromError } from '@/lib/recharge-redirect';

export type ChatVoiceReadState = 'deferred' | 'loading' | 'error' | 'ready';

/** Missing data is not proof that a voice has never been generated. */
export function useChatVoice(
  sessionId: string | null,
  backgroundReady: boolean,
  returnTo: string,
  onError: (message: string) => void
) {
  const router = useRouter();
  const [requestedFor, setRequestedFor] = useState<string | null>(null);
  const enabled = backgroundReady || Boolean(sessionId && requestedFor === sessionId);
  const { enabled: canGenerate } = useFeature('chat.voice');
  const records = useSessionVoiceQuery(sessionId ?? undefined, { enabled });
  // 下线后只有还留着旧语音的对话才需要播放倍速
  const config = useVoiceConfigQuery(
    enabled && (canGenerate || Boolean(records.data?.audio.length))
  );
  const generation = useGenerateVoiceMutation(sessionId ?? undefined);
  const activeSession = useRef(sessionId);
  activeSession.current = sessionId;
  const submitting = useRef(false);
  const byMessage = useMemo(() => toVoiceMap(records.data), [records.data]);
  const readState: ChatVoiceReadState =
    config.isFetching || records.isFetching
      ? 'loading'
      : config.isError || records.isError
        ? 'error'
        : config.isSuccess && records.isSuccess
          ? 'ready'
          : enabled
            ? 'loading'
            : 'deferred';

  // 用 ref 收口易变依赖，确保 load / generate 引用在流式输出期间保持稳定，不击穿 ChatMessageBubble 的 React.memo。
  const latestRef = useRef({
    readState,
    byMessage,
    config,
    records,
    generation,
    returnTo,
    onError,
    router,
  });
  latestRef.current = {
    readState,
    byMessage,
    config,
    records,
    generation,
    returnTo,
    onError,
    router,
  };

  const load = useCallback(() => {
    const sid = activeSession.current;
    if (!sid) return;
    setRequestedFor(sid);
    // Queries already running are shared. Retry only failed/missing reads, never a paid POST.
    const { config: cfg, records: recs } = latestRef.current;
    if (cfg.isError) void cfg.refetch({ cancelRefetch: false });
    if (recs.isError) void recs.refetch({ cancelRefetch: false });
  }, []);

  const generate = useCallback(
    (messageId: string) => {
      const sid = activeSession.current;
      const {
        readState: state,
        byMessage: map,
        generation: gen,
        returnTo: backTo,
        onError: reportError,
        router: nav,
      } = latestRef.current;
      if (state !== 'ready') {
        load();
        return;
      }
      if (!sid || submitting.current || gen.isPending) return;
      if (map.get(messageId)?.status === 'pending') return;
      submitting.current = true;
      gen.mutate(
        { messageId },
        {
          onError: (error) => {
            if (activeSession.current !== sid) return;
            if (redirectToRechargeFromError(nav, error, backTo)) return;
            const code = (error as { code?: string }).code;
            reportError(
              code === 'CONFLICT'
                ? '这条回复正在生成语音'
                : code === 'VOICE_UNAVAILABLE'
                  ? '语音暂时用不了'
                  : '语音生成没能开始，请重试'
            );
          },
          onSettled: () => {
            submitting.current = false;
          },
        }
      );
    },
    [load]
  );
  return {
    /** 能不能生成新的；false 时只播以前生成好的 */
    canGenerate,
    config: config.data,
    byMessage,
    readState,
    load,
    generate,
    submittingMessageId: generation.isPending ? generation.variables?.messageId : undefined,
  };
}
