import type { PaymentLaunchMode } from '@miniapp/shared';
import { renderBridgeTelemetryHelper, renderLoadTimingHelper } from './payment-bridge-scripts.js';

export interface ReturnPageTelemetry {
  token: string;
  launchMode: Extract<
    PaymentLaunchMode,
    'return_tg' | 'return_android' | 'return_web' | 'wallet_handoff'
  >;
}

/**
 * 回跳页浏览器端埋点：加载分段 + 唤起结果。
 * 3 秒内页面被切走记 succeeded，仍在前台记 stalled，点任一按钮记 manual_tap；同一结果只报一次。
 * 只追加独立 IIFE，不触碰页面原有跳转脚本。
 */
export function renderReturnTelemetryScript(telemetry: ReturnPageTelemetry | undefined): string {
  if (!telemetry) return '';
  const embedded = JSON.stringify({
    telemetryUrl: '/api/payment/telemetry',
    telemetryToken: telemetry.token,
    launchMode: telemetry.launchMode,
  }).replaceAll('<', '\\u003c');
  return `(function () {
    var data = ${embedded};
${renderBridgeTelemetryHelper()}
${renderLoadTimingHelper()}
    var loadTiming = collectLoadTiming(false);
    reportStage('return_load', 'succeeded', loadTiming.ready_ms || 0, data.launchMode, loadTiming);
    function report(outcome) {
      reportStage('return_launch', outcome, Date.now() - pageStart, data.launchMode);
    }
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'hidden') report('succeeded');
    });
    window.addEventListener('pagehide', function () { report('succeeded'); });
    setTimeout(function () { if (!document.hidden) report('stalled'); }, 3000);
    var buttons = document.querySelectorAll('.btn');
    for (var i = 0; i < buttons.length; i += 1) {
      buttons[i].addEventListener('click', function () { report('manual_tap'); });
    }
  })();`;
}
