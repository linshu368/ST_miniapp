'use client';

// 所有业务组件对 Telegram 能力的 hooks 入口。
// 规则：业务组件优先从这里 import，不要直接 import '@telegram-apps/sdk-react'。
// 原因：未来迁移独立 web 时只需替换此文件，业务代码不动。

import { useCallback, useEffect, useRef } from 'react';
import {
  backButton,
  downloadFile,
  hapticFeedback,
  initDataUser,
  isTMA,
  miniApp,
  openLink,
  openTelegramLink,
  requestWriteAccess,
  swipeBehavior,
} from '@telegram-apps/sdk-react';
import { openAndroidExternalUrl } from '@/lib/native/capacitor-bridge';
import { isAndroidNativeHost } from '@/lib/policy/runtime-surface';

export {
  useSignal,
  useLaunchParams,
  useRawInitData,
  useRawLaunchParams,
} from '@telegram-apps/sdk-react';

/** 播放页接管竖向滑动，避免下滑被 Telegram 用于收起 WebView；退出恢复原设置。 */
export function suspendTelegramVerticalSwipes(): () => void {
  const noop = () => {};
  let ownsMount = false;
  const unmountOwned = () => {
    try {
      if (ownsMount) swipeBehavior.unmount();
    } catch {
      // SDK 已被其他生命周期清理时，无需阻塞页面退出。
    }
  };
  try {
    if (typeof window === 'undefined' || !isTMA() || !swipeBehavior.mount.isAvailable()) {
      return noop;
    }
    ownsMount = !swipeBehavior.isMounted();
    // SDK 3.x mount 本身会改写为禁用，必须先记录进入前的状态。
    const wasEnabled = swipeBehavior.isVerticalEnabled();
    if (ownsMount) swipeBehavior.mount();
    swipeBehavior.disableVertical();
    return () => {
      try {
        if (wasEnabled) swipeBehavior.enableVertical();
      } catch {
        // 退出期间客户端已断开时，恢复失败不应影响导航。
      } finally {
        unmountOwned();
      }
    };
  } catch {
    // 普通浏览器或旧客户端不能控制原生手势，页面内按钮和触摸识别继续可用。
    unmountOwned();
    return noop;
  }
}

/** 关闭小程序（未满 18 岁时用）；不在 Telegram 里或客户端不支持时返回 false。 */
export function closeTelegramMiniApp(): boolean {
  try {
    if (typeof window === 'undefined' || !isTMA() || !miniApp.close.isAvailable()) return false;
    miniApp.close();
    return true;
  } catch {
    return false;
  }
}

// One native press must not run both the top dialog and its host page. With no dialog,
// preserve the existing SDK behavior of notifying every registered page listener.
type BackListener = { layer: 'page' | 'dialog'; run: () => void };
const backListeners = new Set<BackListener>();
let releaseNativeBack: (() => void) | undefined;

function dispatchNativeBack() {
  const active = [...backListeners];
  const dialog = active.filter((listener) => listener.layer === 'dialog').at(-1);
  if (dialog) dialog.run();
  else active.forEach((listener) => listener.run());
}

/** A null handler releases this owner's native back button subscription. */
export function useTelegramBackButton(
  onClick: (() => void) | null,
  layer: BackListener['layer'] = 'page'
): void {
  const callback = useRef(onClick);
  useEffect(() => {
    callback.current = onClick;
  }, [onClick]);
  const enabled = onClick !== null;
  useEffect(() => {
    if (!enabled || typeof window === 'undefined') return;
    const listener = { layer, run: () => callback.current?.() };
    try {
      if (!isTMA()) return;
      if (!backListeners.size) {
        if (!backButton.isMounted()) backButton.mount();
        backButton.show();
        releaseNativeBack = backButton.onClick(dispatchNativeBack);
      }
      backListeners.add(listener);
      return () => {
        backListeners.delete(listener);
        if (backListeners.size) return;
        try {
          releaseNativeBack?.();
          backButton.hide();
        } catch {
          // The client can disconnect while the final owner is leaving.
        } finally {
          releaseNativeBack = undefined;
        }
      };
    } catch {
      // Ordinary browsers and old Telegram clients use the page's own controls.
    }
  }, [enabled, layer]);
}

/**
 * 触觉反馈封装。夜间 + 单手场景下，轻微震动是"情感连接"的低成本信号：
 * - `impact('light')`：用户发出消息时，轻轻一震——"放心，送出去了"
 * - `selection()`：收到 AI 新消息时，极轻的选择感反馈——"她回了"
 *
 * 返回稳定的回调，可安全挂在事件处理器/effect 依赖里。非 TMA 环境 no-op。
 */
type ImpactStyle = 'light' | 'medium' | 'heavy' | 'rigid' | 'soft';

export function useHaptic(): {
  /** 最轻的一档——语义上的"气息感"，用于她回消息这种极克制的场景。
   *  实现上走 selectionChanged（Telegram 三档里最轻的），不要改成 impact。 */
  whisper: () => void;
  impact: (style?: ImpactStyle) => void;
  selection: () => void;
  notification: (type: 'success' | 'warning' | 'error') => void;
} {
  const impact = useCallback((style: ImpactStyle = 'light') => {
    try {
      if (typeof window === 'undefined' || !isTMA()) return;
      if (hapticFeedback.impactOccurred.isAvailable()) {
        hapticFeedback.impactOccurred(style);
      }
    } catch {
      // 静默
    }
  }, []);

  const selection = useCallback(() => {
    try {
      if (typeof window === 'undefined' || !isTMA()) return;
      if (hapticFeedback.selectionChanged.isAvailable()) {
        hapticFeedback.selectionChanged();
      }
    } catch {
      // 静默
    }
  }, []);

  const notification = useCallback((type: 'success' | 'warning' | 'error') => {
    try {
      if (typeof window === 'undefined' || !isTMA()) return;
      if (hapticFeedback.notificationOccurred.isAvailable()) {
        hapticFeedback.notificationOccurred(type);
      }
    } catch {
      // 静默
    }
  }, []);

  // whisper 和 selection 走同一个底层 API，但语义上 whisper 明确"请勿升级为 impact"
  const whisper = selection;

  return { whisper, impact, selection, notification };
}

/**
 * 交给 Telegram 用浏览器打开，Mini App 自身不导航。
 *
 * 必须走 SDK 的 openLink（web_app_open_link 桥），不要判断 window.Telegram.WebApp：
 * 那个全局来自官方 telegram-web-app.js，本项目从不引入，判断恒为假，最终一律退化成
 * location.assign——在 Mini App 的 WebView 里原地跳转，既拿不到外部浏览器，还会被
 * 随后的客户端路由抢跑丢弃。
 */
export function openExternalUrl(url: string): void {
  if (typeof window === 'undefined') return;

  if (isAndroidNativeHost()) {
    void openAndroidExternalUrl(url);
    return;
  }

  try {
    if (openLink.isAvailable()) {
      openLink(url);
      return;
    }
  } catch {
    // 非 TMA 或旧版客户端，落回普通浏览器导航。
  }

  window.location.assign(url);
}

/** 请求客户端文件下载：Telegram 走原生下载框；Android 走 @capacitor/browser 唤起系统浏览器下载；Web 走隐藏锚点下载。 */
export async function requestTelegramFileDownload(url: string, fileName: string): Promise<boolean> {
  if (typeof window === 'undefined') return false;

  if (!isTMA()) {
    const parsed = new URL(url, window.location.origin);
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return false;
    if (isAndroidNativeHost()) {
      return openAndroidExternalUrl(parsed.toString());
    }
    const anchor = document.createElement('a');
    anchor.href = parsed.toString();
    anchor.download = fileName;
    anchor.target = '_blank';
    anchor.rel = 'noopener noreferrer';
    anchor.click();
    return true;
  }

  if (!downloadFile.isAvailable()) return false;
  await downloadFile(url, fileName);
  return true;
}

/** 在 Telegram 内打开 t.me 链接；Android 经 @capacitor/browser 唤起系统处理；失败时不离开 MiniApp。 */
export function openTelegramCommunity(url: string): boolean {
  if (typeof window === 'undefined') return false;
  try {
    if (!isTMA()) {
      const parsed = new URL(url);
      if (
        parsed.protocol !== 'https:' ||
        parsed.hostname !== 't.me' ||
        parsed.username ||
        parsed.password
      )
        return false;
      if (isAndroidNativeHost()) {
        void openAndroidExternalUrl(parsed.toString());
        return true;
      }
      const opened = window.open(parsed.toString(), '_blank');
      if (opened) opened.opener = null;
      return Boolean(opened);
    }
    if (!openTelegramLink.isAvailable()) return false;
    openTelegramLink(url);
    return true;
  } catch {
    return false;
  }
}

export function openPaymentUrl(url: string): void {
  if (typeof window === 'undefined') return;

  // 支付平台只返回 https 托管收银台，交给 Telegram openLink 在外部浏览器打开。
  openExternalUrl(url);
}

/** 判断当前是否运行于 Telegram MiniApp WebView 环境。 */
export function isTelegramRuntime(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return isTMA();
  } catch {
    return false;
  }
}

/** 读取当前 Telegram 会话 initData 中是否已具备主 Bot 私信权限。非 TG 环境返回 false。 */
export function hasTelegramWriteAccess(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    if (!isTMA()) return false;
    return initDataUser()?.allows_write_to_pm === true;
  } catch {
    return false;
  }
}

export type TelegramWriteAccessOutcome = 'allowed' | 'cancelled' | 'unavailable' | 'failed';

/** 调起 Telegram 原生一键「允许发送消息」确认框；不在 TG 或客户端不支持时静默返回 unavailable。 */
export async function requestTelegramWriteAccess(): Promise<TelegramWriteAccessOutcome> {
  if (typeof window === 'undefined') return 'unavailable';
  try {
    if (!isTMA() || !requestWriteAccess.isAvailable()) return 'unavailable';
    const result = await requestWriteAccess();
    return result === 'allowed' ? 'allowed' : 'cancelled';
  } catch {
    return 'failed';
  }
}
