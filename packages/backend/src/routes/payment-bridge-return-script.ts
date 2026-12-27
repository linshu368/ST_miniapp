/**
 * 支付桥接页切回监听与到账自动回跳内嵌脚本。
 * 从 payment-bridge-scripts.ts 拆出以控制单文件复杂度，零外部依赖。
 */

import { renderBridgeTelemetryHelper } from './payment-bridge-scripts.js';

function renderReturnPaidHelpers(): string {
  return `    var returnMode = data.returnSurface === 'android' ? 'return_android' : data.returnSurface === 'web' ? 'return_web' : 'return_tg';
    var paidAt = 0;
    function reportReturnLaunch(outcome) {
      reportStage('return_launch', outcome, paidAt ? Date.now() - paidAt : 0, returnMode);
    }
    // 自动跳回后 3 秒内页面被切走算成功，仍停在前台记 stalled；两者可先后出现（慢成功）。
    function trackAutoReturn() {
      document.addEventListener('visibilitychange', function () {
        if (document.visibilityState === 'hidden') reportReturnLaunch('succeeded');
      });
      window.addEventListener('pagehide', function () { reportReturnLaunch('succeeded'); });
      setTimeout(function () { if (!document.hidden) reportReturnLaunch('stalled'); }, 3000);
    }
    function showPaidForManualTap() {
      if (titleEl) titleEl.textContent = '支付成功，已到账';
      if (hintEl) hintEl.textContent = '星尘/会员已确认到账！请点击下方蓝色按钮返回 Telegram。';
      ['open-btn', 'app-btn', 'copy-btn'].forEach(function (id) {
        var el = document.getElementById(id);
        if (el) el.hidden = true;
      });
      if (returnBtn) {
        returnBtn.textContent = '点击返回 Telegram';
        returnBtn.classList.add('ready');
        returnBtn.addEventListener('click', function () { reportReturnLaunch('manual_tap'); });
      }
      setStatus('如使用第三方 Telegram 客户端，可直接手动切换回 Telegram 查看。');
    }
    function handlePaid() {
      redirected = true;
      paidAt = Date.now();
      stopPoll();
      // iOS Safari 通过 JS location.replace 跳 https://t.me 不会触发 Universal Link，交由用户手势点击。
      if (isIOS && data.returnSurface === 'telegram') { showPaidForManualTap(); return; }
      trackAutoReturn();
      setStatus('支付成功，正在返回…');
      if (data.returnSurface === 'android') {
        if (titleEl) titleEl.textContent = '支付成功，已到账';
        if (hintEl) hintEl.textContent = '星尘/会员已确认到账！正在返回秘境 App，如未自动跳转请点击下方按钮。';
        if (returnBtn) { returnBtn.textContent = '返回秘境 App'; returnBtn.classList.add('ready'); }
        window.location.replace(data.returnUrl);
        if (isPureChrome && data.androidIntentUrl) {
          setTimeout(function () { if (!document.hidden) window.location.replace(data.androidIntentUrl); }, 900);
        }
        return;
      }
      window.location.replace(data.returnUrl);
    }`;
}

export function renderReturnWatcherScript(): string {
  return `(function () {
    var raw = document.getElementById('pay-data');
    if (!raw) return;
    var data = JSON.parse(raw.textContent || '{}');
    if (!data.statusUrl || !data.returnUrl) return;
    var ua = navigator.userAgent || '';
    var isMobile = /Mobile|iPhone|iPod|Android|Windows Phone|BlackBerry/i.test(ua);
    var isIOS = /iPhone|iPad|iPod/i.test(ua);
    var isPureChrome = /Android/i.test(ua) && /Chrome\\//i.test(ua) && !/MiuiBrowser|XiaoMi|HuaweiBrowser|HeyTapBrowser|VivoBrowser|MQQBrowser|QQBrowser|UCBrowser|Quark|BaiduBoxApp|baidubrowser|SamsungBrowser|EdgA|OPR|MicroMessenger|AlipayClient|AliApp\\(AP/i.test(ua);
    var titleEl = document.getElementById('title');
    var hintEl = document.getElementById('hint');
    var statusEl = document.getElementById('status');
    var returnBtn = document.getElementById('return-btn');
    if (returnBtn && data.returnSurface === 'android' && isPureChrome && data.androidIntentUrl) {
      returnBtn.addEventListener('click', function () { returnBtn.setAttribute('href', data.androidIntentUrl); });
    }
    var launchedAt = Date.now();
    var hiddenAt = 0;
    var wasHidden = false;
    var polling = false;
    var inFlight = false;
    var needsImmediate = false;
    var redirected = false;
    var timer = null;
    var remaining = 0;
    var fastChecks = 0;
${renderBridgeTelemetryHelper()}

    function nextDelay(fallbackMs) {
      if (fastChecks > 0) { fastChecks -= 1; return 1000; }
      return fallbackMs;
    }
    function setStatus(text) { if (statusEl) statusEl.textContent = text; }
    function highlightReturn() { if (returnBtn) returnBtn.classList.add('ready'); }
    function stopPoll() { polling = false; needsImmediate = false; if (timer) { clearTimeout(timer); timer = null; } }
    function scheduleNext(delayMs) {
      if (redirected || !polling || remaining <= 0) { stopPoll(); return; }
      if (timer) clearTimeout(timer);
      timer = setTimeout(function () { timer = null; runPoll(); }, delayMs);
    }
${renderReturnPaidHelpers()}
    function runPoll() {
      if (redirected || remaining <= 0) { stopPoll(); return; }
      if (document.visibilityState === 'hidden') { scheduleNext(2000); return; }
      if (inFlight) { needsImmediate = true; return; }
      inFlight = true;
      remaining -= 1;
      fetch(data.statusUrl, { cache: 'no-store' })
        .then(function (r) { return r.ok ? r.json() : null; })
        .then(function (body) {
          inFlight = false;
          var st = body && body.success && body.data ? body.data : null;
          if (st && st.paid) { handlePaid(); return; }
          if (st && (st.status === 'expired' || st.status === 'failed')) {
            stopPoll();
            setStatus('订单已关闭，可点击上方按钮返回查看。');
            return;
          }
          if (needsImmediate) { needsImmediate = false; runPoll(); return; }
          scheduleNext(nextDelay(isMobile ? 2000 : 3000));
        })
        .catch(function () {
          inFlight = false;
          if (needsImmediate) { needsImmediate = false; runPoll(); return; }
          scheduleNext(nextDelay(isMobile ? 2000 : 3000));
        });
    }
    function resumePolling(maxTries, burstCount, announce) {
      if (redirected || document.visibilityState === 'hidden') return;
      polling = true;
      remaining = Math.max(remaining, maxTries);
      if (burstCount > fastChecks) fastChecks = burstCount;
      if (announce) { highlightReturn(); setStatus('正在确认支付结果，确认到账后将自动提示或跳转…'); }
      if (timer) { clearTimeout(timer); timer = null; }
      runPoll();
    }

    if (isMobile) {
      document.addEventListener('visibilitychange', function () {
        if (document.visibilityState === 'hidden') { wasHidden = true; if (!hiddenAt) hiddenAt = Date.now(); return; }
        if (wasHidden) {
          reportStage('bridge_resume', 'succeeded', hiddenAt ? Date.now() - hiddenAt : 0, data.wapPayUrl ? 'wap' : data.deeplink ? 'wechat_deeplink' : 'form_submit');
          resumePolling(22, 6, true);
        }
      });
      window.addEventListener('pageshow', function (event) {
        if (event && event.persisted) resumePolling(22, 6, true);
      });
      window.addEventListener('focus', function () {
        if (wasHidden || Date.now() - launchedAt >= 1500) resumePolling(22, 6, true);
      });
      // 兜底：若 Safari 返回时重建页面未触发 visibilitychange，3.5s 后启动低频查单；切回时会立即打断并提速。
      setTimeout(function () { if (!polling) resumePolling(20, 0, false); }, 3500);
    } else if (data.watchOnDesktop) {
      polling = true;
      remaining = 100;
      timer = setTimeout(function () { timer = null; runPoll(); }, 3000);
    }
  })();`;
}
