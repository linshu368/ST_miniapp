'use client';

import { create } from 'zustand';

import type { ReplyTarget } from '@/lib/background-reply/settle';

/**
 * 离开对话页时还没出结果的回复。只在内存里：刷新 App 后胶囊消失，回复照样在对话里。
 * - returnHref：点胶囊回到哪（带 ?session= 与来源，回去还是那个会话）；
 * - readyAt：出结果的时间（完成 / 中断 / 失败 / 超时兜底都算）。
 */
export interface BackgroundReply {
  sessionId: string;
  returnHref: string;
  target: ReplyTarget | null;
  leftAt: number;
  readyAt: number | null;
}

/** 一次性引导走到哪一步；leave = 选了出去逛逛、正在替他按返回；waiting = 交给用户自己读，等变绿 */
export type ReplyTourStep =
  | 'propose'
  | 'leave'
  | 'pill'
  | 'novels'
  | 'book'
  | 'read'
  | 'handoff'
  | 'waiting'
  | 'green';

export interface ReplyTourState {
  step: ReplyTourStep;
  sessionId: string;
}

const MAX_REPLIES = 3;

interface BackgroundReplyState {
  replies: BackgroundReply[];
  tour: ReplyTourState | null;
  /**
   * 用户按了返回、正在离开哪个会话。离开要等新页面加载完才真正卸载对话页，
   * 回复可能恰好在这段时间写完；按返回那一刻还在写，就照样交给胶囊。
   */
  leaving: { sessionId: string; at: number } | null;
  noteLeaving: (sessionId: string) => void;
  track: (reply: Omit<BackgroundReply, 'leftAt' | 'readyAt'>, ready?: boolean) => void;
  markReady: (sessionId: string) => void;
  clear: (sessionId: string) => void;
  setTour: (tour: ReplyTourState | null) => void;
}

export const useBackgroundReplyStore = create<BackgroundReplyState>((set) => ({
  replies: [],
  tour: null,
  leaving: null,
  noteLeaving: (sessionId) => set({ leaving: { sessionId, at: Date.now() } }),
  track: (reply, ready = false) =>
    set((state) => {
      const now = Date.now();
      const others = state.replies.filter((item) => item.sessionId !== reply.sessionId);
      const next = [...others, { ...reply, leftAt: now, readyAt: ready ? now : null }];
      return { replies: next.slice(-MAX_REPLIES) };
    }),
  markReady: (sessionId) =>
    set((state) => ({
      replies: state.replies.map((item) =>
        item.sessionId === sessionId && item.readyAt === null
          ? { ...item, readyAt: Date.now() }
          : item
      ),
    })),
  clear: (sessionId) =>
    set((state) =>
      state.replies.some((item) => item.sessionId === sessionId)
        ? { replies: state.replies.filter((item) => item.sessionId !== sessionId) }
        : state
    ),
  setTour: (tour) => set({ tour }),
}));

/** 点胶囊去哪：最早出结果的那个；都还没出结果就去最近离开的那个 */
export function pickReturnReply(replies: readonly BackgroundReply[]): BackgroundReply | null {
  const ready = replies
    .filter((item) => item.readyAt !== null)
    .sort((a, b) => (a.readyAt ?? 0) - (b.readyAt ?? 0));
  return ready[0] ?? replies.at(-1) ?? null;
}
