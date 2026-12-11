'use client';

import { create } from 'zustand';

/**
 * 简介挂链接抽屉的开关、刚复制提示与「复制后等用户回来」标记。
 * 抽屉挂在全局宿主里，「我的」页、聊天弹窗、充值页星尘不足弹窗共用同一份抽屉。
 */
interface BioLinkSheetState {
  open: boolean;
  /** 复制过、还没检测到挂上：回到前台时自动检测一次 */
  awaitingReturn: boolean;
  /** 本次打开是否刚刚触发了一键复制（用于展示「已复制，去 TG 粘贴」） */
  copiedJustNow: boolean;
  openDetail: () => void;
  openAfterCopy: () => void;
  markCopied: () => void;
  clearAwaitingReturn: () => void;
  close: () => void;
}

export const useBioLinkSheet = create<BioLinkSheetState>((set) => ({
  open: false,
  awaitingReturn: false,
  copiedJustNow: false,
  openDetail: () => set({ open: true, copiedJustNow: false }),
  openAfterCopy: () => set({ open: true, awaitingReturn: true, copiedJustNow: true }),
  markCopied: () => set({ awaitingReturn: true, copiedJustNow: true }),
  clearAwaitingReturn: () => set({ awaitingReturn: false }),
  close: () => set({ open: false, copiedJustNow: false }),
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

/** 复制并打开抽屉：供未挂/断链入口及弹窗的点击处理直接调用。 */
export function copyAndOpenBioSheet(text: string): void {
  copyBioText(text);
  useBioLinkSheet.getState().openAfterCopy();
}

/** 打开详情抽屉（不覆盖剪贴板）：供「我的」页点整行或查看已挂状态时调用。 */
export function openBioDetailSheet(): void {
  useBioLinkSheet.getState().openDetail();
}
