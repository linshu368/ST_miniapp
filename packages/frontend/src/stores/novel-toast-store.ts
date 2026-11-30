'use client';

import { create } from 'zustand';

/** 小说页内的轻提示：同一时间只显示最后一条，1.6 秒后消失 */
interface NovelToastState {
  message: string | null;
  seq: number;
  show: (message: string) => void;
  clear: (seq: number) => void;
}

export const useNovelToastStore = create<NovelToastState>((set, get) => ({
  message: null,
  seq: 0,
  show: (message) => set({ message, seq: get().seq + 1 }),
  clear: (seq) => {
    if (get().seq === seq) set({ message: null });
  },
}));
