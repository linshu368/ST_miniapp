'use client';

import { create } from 'zustand';

/**
 * 复制抽屉的开关与「复制后等用户回来」标记。抽屉挂在全局宿主里，「我的」页那一行、
 * 聊天里的弹窗、充值页星尘不足弹窗都只负责复制并打开它。
 */
interface BioLinkSheetState {
  open: boolean;
  /** 复制过、还没检测到挂上：回到前台时自动检测一次 */
  awaitingReturn: boolean;
  openAfterCopy: () => void;
  close: () => void;
  settle: () => void;
}

export const useBioLinkSheet = create<BioLinkSheetState>((set) => ({
  open: false,
  awaitingReturn: false,
  openAfterCopy: () => set({ open: true, awaitingReturn: true }),
  close: () => set({ open: false }),
  settle: () => set({ open: false, awaitingReturn: false }),
}));

/**
 * 写剪贴板必须在点击的同步栈里调用（前面不能有 await），否则 iOS 会拒绝。
 * 失败（非 https、权限受限）静默：抽屉里有原文，用户还能长按复制。
 */
export function copyBioText(text: string): void {
  try {
    void navigator.clipboard?.writeText(text).catch(() => undefined);
  } catch {
    // ignore
  }
}

/** 复制并打开抽屉：供各入口的点击处理直接调用。 */
export function copyAndOpenBioSheet(text: string): void {
  copyBioText(text);
  useBioLinkSheet.getState().openAfterCopy();
}
