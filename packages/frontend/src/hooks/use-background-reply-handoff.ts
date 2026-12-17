'use client';

import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';

import {
  consumeReplyTour,
  recordReplyTourEvent,
  useGrowthPromptsQuery,
} from '@/lib/api/growth-prompts';
import type { ReplyTarget } from '@/lib/background-reply/settle';
import { claimPromptSlot, isPromptSlotTaken, useRoundsThisVisit } from '@/lib/growth/prompt-visit';
import type { StreamingTurn } from '@/lib/merge-streaming-messages';
import { useBackgroundReplyStore } from '@/stores/background-reply-store';

interface HandoffInput {
  sessionId: string | null;
  /** 回到这个会话的地址（带 ?session= 与来源） */
  returnHref: string;
  generating: boolean;
  serverBusy: boolean;
  streaming: StreamingTurn | null;
  readDraft: () => string;
}

function targetOf(streaming: StreamingTurn): ReplyTarget {
  return {
    requestId: streaming.requestId,
    assistantMessageId: streaming.assistantMessageId,
    turnIndex: streaming.turnIndex,
    revision: streaming.revision,
  };
}

/** 引导只在"平静"时出现：页面在前台、没有别的对话框 */
function isCalm(): boolean {
  if (document.visibilityState !== 'visible') return false;
  return !document.querySelector('[role="dialog"], [role="alertdialog"]');
}

/**
 * 此刻还在写的那一轮：本页发起的返回它的身份；不是本页发起、只知道服务端还有一条在写返回 null；
 * 没在写返回 undefined。
 */
function inFlightTarget(input: HandoffInput): ReplyTarget | null | undefined {
  if (input.generating && input.streaming && !input.streaming.status) {
    return targetOf(input.streaming);
  }
  return input.serverBusy ? null : undefined;
}

/**
 * 对话页与后台回复胶囊的交接：
 * - 进入（或切到）某个会话：用户自己回来了，清掉它的胶囊；
 * - 离开对话页时还没出结果：记下这一轮，交给全局胶囊去等。离开页面只停读流，后端照常写完；
 * - 按返回时还在写、但新页面加载完之前就写完了：照样交给胶囊，它一查就变绿，用户知道该回来看；
 * - 引导要求离开、但回复恰好已经出完：直接记成已出结果，引导照常往下走。
 */
export function useBackgroundReplyHandoff(input: HandoffInput) {
  const latest = useRef(input);
  latest.current = input;
  const atLeave = useRef<ReplyTarget | null | undefined>(undefined);

  useEffect(() => {
    if (input.sessionId) useBackgroundReplyStore.getState().clear(input.sessionId);
  }, [input.sessionId]);

  useEffect(
    () =>
      useBackgroundReplyStore.subscribe((state, previous) => {
        if (state.leaving === previous.leaving) return;
        if (state.leaving?.sessionId === latest.current.sessionId) {
          atLeave.current = inFlightTarget(latest.current);
        }
      }),
    []
  );

  useEffect(
    () => () => {
      const { sessionId, returnHref } = latest.current;
      if (!sessionId) return;
      const store = useBackgroundReplyStore.getState();
      const now = inFlightTarget(latest.current);
      const target = now !== undefined ? now : atLeave.current;
      if (target !== undefined) store.track({ sessionId, returnHref, target });
      else if (store.tour?.sessionId === sessionId) {
        store.track({ sessionId, returnHref, target: null }, true);
      }
    },
    []
  );

  useReplyTourTrigger(input.sessionId, input.generating, latest);
}

/**
 * 一次性引导的时机：累计轮数（服务端 + 本次打开）够了，回复等了 wait_ms 还没出结果。
 * 与增长弹窗共用本次打开唯一的弹窗位；输入框里有正在写的字就不打扰。
 */
function useReplyTourTrigger(
  sessionId: string | null,
  generating: boolean,
  latest: { readonly current: HandoffInput }
) {
  const client = useQueryClient();
  // 只在真的在等回复时才取资格；同一个 key 与增长弹窗共享，不会多请求
  const prompts = useGrowthPromptsQuery(generating);
  const roundsThisVisit = useRoundsThisVisit();
  const touring = useBackgroundReplyStore((state) => state.tour !== null);
  const tour = prompts.data?.reply_tour ?? null;
  const rounds = (prompts.data?.total_rounds ?? 0) + roundsThisVisit;

  useEffect(() => {
    if (!generating || !sessionId || !tour || touring || rounds < tour.at_rounds) return;
    const timer = window.setTimeout(() => {
      if (!latest.current.generating || latest.current.readDraft().trim()) return;
      if (isPromptSlotTaken() || !isCalm() || !claimPromptSlot()) return;
      consumeReplyTour(client);
      // 键盘还开着会挡住引导；输入框是空的，收起它不丢东西
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      useBackgroundReplyStore.getState().setTour({ step: 'propose', sessionId });
      void recordReplyTourEvent('shown');
    }, tour.wait_ms);
    return () => window.clearTimeout(timer);
  }, [client, generating, latest, rounds, sessionId, tour, touring]);
}
