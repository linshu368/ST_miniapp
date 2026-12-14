'use client';

// Telegram SDK 的一次性初始化。
// 说明：
// - 必须在浏览器端调用（SSR 不执行）
// - 非 Telegram 环境会抛错，这里吞掉错误保证开发期可在普通浏览器跑
// - 真机测试必须在 Telegram 客户端内完成
import { init, isTMA, miniApp, viewport } from '@telegram-apps/sdk-react';
import type {} from '@/lib/perf/early-startup';
import { recordTelegramInitState, telegramInitState } from '@/lib/sentry/diagnostic-state';

export function initTelegramSdk(): void {
  if (typeof window === 'undefined') return;
  // Partial initialization can already own SDK subscriptions; do not blindly re-enter it.
  if (telegramInitState() !== 'not_started') return;
  recordTelegramInitState('initializing');
  let stage: 'environment_probe' | 'sdk_init' = 'environment_probe';

  try {
    // isTMA 判断是否在 Telegram Mini App 环境内
    if (!isTMA()) {
      // 开发期（普通浏览器）直接跳过，不要引入 mock 模块；
      // 需要调试 Telegram 能力时用真机或 Telegram Desktop 预览分支。
      recordTelegramInitState('skipped');
      return;
    }
    stage = 'sdk_init';
    init();
    recordTelegramInitState('initialized');
    bindTelegramSafeArea();
  } catch {
    recordTelegramInitState('failed');
    void import('@/lib/sentry/client')
      .then(({ sendSentryLog }) => sendSentryLog('warn', 'telegram.sdk_init_failed', { stage }))
      .catch(() => {});
    // SDK 初始化失败不阻塞业务（如旧版 TG 客户端）
  }
}

/**
 * 贴底的输入区要避开 iOS 小白条，但 Telegram WebView 里 env(safe-area-inset-bottom) 常读成 0。
 * 挂载 viewport 后 SDK 会写入 --tg-viewport-safe-area-inset-* 变量；旧客户端拿不到时
 * 输入区退回 env() 和最小留白，所以这里任何失败都只吞掉，不影响 SDK 初始化结果。
 */
function bindTelegramSafeArea(): void {
  try {
    if (!viewport?.mount?.isAvailable?.()) return;
    viewport
      .mount()
      .then(() => {
        if (viewport.bindCssVars.isAvailable() && !viewport.isCssVarsBound())
          viewport.bindCssVars();
      })
      .catch(() => {});
  } catch {
    // 同上：安全区变量只是增强。
  }
}

/** init() 只建立 SDK 通信；框架提交渲染后还需显式撤下 Telegram 原生启动占位。 */
export function notifyTelegramReady(): 'sent' | 'unavailable' | 'failed' {
  if (typeof window !== 'undefined' && window.__miniappStartup?.status === 'sent') return 'sent';
  try {
    if (typeof window === 'undefined' || !isTMA() || !miniApp.ready.isAvailable()) {
      return 'unavailable';
    }
    miniApp.ready();
    if (window.__miniappStartup) {
      window.__miniappStartup.status = 'sent';
      window.__miniappStartup.readyAt = performance.now();
    }
    return 'sent';
  } catch {
    // 旧客户端/桥接异常不能阻塞普通页面，也不能伪造 ready 已发送的指标。
    return 'failed';
  }
}
