/**
 * 支付桥接页内嵌脚本。
 * 与 payment-bridge-page.ts 分离以控制单文件复杂度，零外部依赖。
 */

/** 中转页与回跳页共用的上报函数；依赖页面脚本里已声明的 data.telemetryUrl / data.telemetryToken。 */
export function renderBridgeTelemetryHelper(): string {
  return `    var pageStart = Date.now();
    var sentKeys = {};
    function reportStage(stage, outcome, durationMs, launchMode, timing) {
      if (!data.telemetryUrl || !data.telemetryToken) return;
      var key = stage + ':' + outcome;
      if (sentKeys[key]) return;
      sentKeys[key] = true;
      var body = {
        t: data.telemetryToken,
        stage: stage,
        duration_ms: Math.min(1800000, Math.max(0, Math.round(durationMs))),
        outcome: outcome,
        launch_mode: launchMode || 'unknown'
      };
      if (timing) body.timing = timing;
      var payload = JSON.stringify(body);
      try {
        if (navigator.sendBeacon && navigator.sendBeacon(data.telemetryUrl, payload)) return;
      } catch (e) {}
      try {
        if (typeof fetch === 'function') {
          fetch(data.telemetryUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
            body: payload,
            keepalive: true
          }).catch(function () {});
        }
      } catch (e) {}
    }`;
}

/**
 * 页面加载分段（Navigation Timing）。withOpenGap 时读取前端打开外链前附加的 ot（同一设备时钟），
 * 得到「调用 openLink → 外部浏览器开始导航」的间隔；越界或取不到的字段直接省略，避免整条上报被拒。
 */
export function renderLoadTimingHelper(): string {
  return `    function collectLoadTiming(withOpenGap) {
      var timing = {};
      function put(key, value) {
        if (typeof value === 'number' && isFinite(value) && value >= 0 && value <= 1800000) {
          timing[key] = Math.round(value);
        }
      }
      try {
        var perf = window.performance;
        if (!perf) return timing;
        var nav = perf.getEntriesByType ? perf.getEntriesByType('navigation')[0] : null;
        if (nav) {
          put('dns_ms', nav.domainLookupEnd - nav.domainLookupStart);
          put('connect_ms', nav.connectEnd - nav.connectStart);
          if (nav.responseStart > 0) put('ttfb_ms', nav.responseStart - nav.requestStart);
        }
        if (typeof perf.now === 'function') put('ready_ms', perf.now());
        if (withOpenGap) {
          var match = /[?&]ot=(\\d{10,16})(?:&|$)/.exec(window.location.search);
          var origin = perf.timeOrigin || (perf.timing && perf.timing.navigationStart) || 0;
          if (match && origin > 0) put('open_gap_ms', origin - Number(match[1]));
        }
      } catch (e) {}
      return timing;
    }`;
}

function renderBridgeLoadReport(launchModeExpr: string): string {
  return `    var loadTiming = collectLoadTiming(true);
    reportStage('bridge_load', 'succeeded', loadTiming.ready_ms || 0, ${launchModeExpr}, loadTiming);`;
}

function renderAlipayFormHelper(): string {
  return `    function submitForm(target) {
      var skip = { sign: true, sign_type: true };
      var fields = data.fields || {};
      if (data.method === 'GET') {
        var u = new URL(data.action);
        Object.keys(fields).forEach(function (k) { if (!skip[k]) u.searchParams.set(k, fields[k]); });
        if (fields.sign) u.searchParams.set('sign', fields.sign);
        if (fields.sign_type) u.searchParams.set('sign_type', fields.sign_type);
        window.location.href = u.toString();
        return;
      }
      var form = document.createElement('form');
      form.method = data.method || 'POST';
      form.action = data.action;
      form.acceptCharset = data.charset || 'UTF-8';
      form.target = target;
      form.style.display = 'none';
      Object.keys(fields).forEach(function (k) {
        if (skip[k]) return;
        var inp = document.createElement('input');
        inp.type = 'hidden'; inp.name = k; inp.value = fields[k];
        form.appendChild(inp);
      });
      ['sign', 'sign_type'].forEach(function (k) {
        if (!fields[k]) return;
        var inp = document.createElement('input');
        inp.type = 'hidden'; inp.name = k; inp.value = fields[k];
        form.appendChild(inp);
      });
      document.body.appendChild(form);
      form.submit();
      document.body.removeChild(form);
    }`;
}

function renderAlipayCopyHelper(): string {
  return `    function copyScanLink() {
      var text = data.scanUrl || data.wapPayUrl || window.location.href;
      var status = document.getElementById('status');
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(function () {
          if (status) status.textContent = '支付链接已复制，请用手机支付宝扫码或打开链接付款。';
        }, function () {
          if (status) status.textContent = '复制失败，请长按地址栏手动复制本页链接到手机打开。';
        });
        return;
      }
      if (status) status.textContent = '请长按地址栏手动复制本页链接到手机打开。';
    }`;
}

export function renderAlipayLaunchScript(): string {
  return `(function () {
    var raw = document.getElementById('pay-data');
    if (!raw) return;
    var data = JSON.parse(raw.textContent || '{}');
    var ua = navigator.userAgent || '';
    var inWechat = /MicroMessenger/i.test(ua);
    var isMobile = /Mobile|iPhone|iPod|Android|Windows Phone|BlackBerry/i.test(ua);
    var title = document.getElementById('title');
    var btn = document.getElementById('open-btn');
    var appBtn = document.getElementById('app-btn');
    var hint = document.getElementById('hint');
    var qrWrap = document.getElementById('qr-wrap');
    var copyBtn = document.getElementById('copy-btn');
    var launchMode = data.wapPayUrl ? 'wap' : 'form_submit';
    var leftPage = false;
${renderBridgeTelemetryHelper()}
${renderLoadTimingHelper()}
${renderBridgeLoadReport('launchMode')}
${renderAlipayFormHelper()}

    function openOfficialWap() {
      if (data.wapPayUrl) { window.location.href = data.wapPayUrl; return; }
      submitForm('_self');
    }

    function markCashierLeft() {
      if (leftPage) return;
      leftPage = true;
      reportStage('bridge_to_cashier', 'succeeded', Date.now() - pageStart, launchMode);
    }

${renderAlipayCopyHelper()}

    if (inWechat) {
      reportStage('bridge_to_cashier', 'blocked', Date.now() - pageStart, launchMode);
      if (title) title.textContent = '请在系统浏览器中打开';
      if (hint) hint.textContent = '微信内无法直接拉起支付宝，请点击右上角「⋯」选择「在浏览器打开」，或复制链接到 Safari / 手机浏览器付款。';
      if (btn) btn.hidden = true;
      if (appBtn) appBtn.hidden = true;
      if (copyBtn) {
        copyBtn.hidden = false;
        copyBtn.addEventListener('click', copyScanLink);
      }
      return;
    }

    if (isMobile) {
      document.addEventListener('visibilitychange', function () {
        if (document.visibilityState === 'hidden') markCashierLeft();
      });
      window.addEventListener('pagehide', markCashierLeft);
      if (btn) {
        btn.addEventListener('click', function () {
          reportStage('bridge_to_cashier', 'manual_tap', Date.now() - pageStart, launchMode);
          openOfficialWap();
        });
      }
      if (appBtn) {
        appBtn.addEventListener('click', function () {
          launchMode = 'deeplink';
          reportStage('bridge_to_cashier', 'manual_tap', Date.now() - pageStart, 'deeplink');
        });
      }
      if (hint) {
        hint.textContent = data.wapPayUrl
          ? '正在前往支付宝官方收银台，如未自动跳转请点击下方按钮。'
          : '正在通过支付宝网关跳转，如超过 3 秒无响应请点击下方按钮重试。';
      }
      openOfficialWap();
      // 若浏览器拦截了自动跳或用户切回仍停留在桥接页，提权原生 App 直唤按钮减少犹豫与重试耗时。
      setTimeout(function () {
        if (document.hidden || !appBtn || appBtn.hidden) return;
        appBtn.classList.add('ready');
        if (hint) hint.textContent = '如未自动弹出支付宝，请点击蓝色按钮「直接唤起支付宝 App」付款。';
      }, 1800);
      // 仅在降级为表单提交（无 app-btn）且 2.5s 后仍停留在前台时高亮重试按钮，不打断正常拉起。
      if (!data.wapPayUrl) {
        setTimeout(function () {
          if (document.hidden || !btn || btn.hidden) return;
          btn.classList.add('ready');
          if (hint) hint.textContent = '跳转较慢，请点击上方按钮重试打开支付宝。';
        }, 2500);
      }
      setTimeout(function () {
        if (!leftPage && !document.hidden) {
          reportStage('bridge_to_cashier', 'stalled', Date.now() - pageStart, launchMode);
        }
      }, 3000);
      return;
    }

    // PC：展示真实二维码（服务端 SVG），不再把手机 WAP 页塞进 iframe 假装扫码。
    reportStage('bridge_to_cashier', 'succeeded', Date.now() - pageStart, 'desktop_qr');
    if (title) title.textContent = '请扫码支付';
    if (hint) hint.textContent = data.hasQr
      ? '请使用手机支付宝扫描下方二维码，支付完成后本页会自动跳转。'
      : '电脑端请复制支付链接到手机支付宝打开，支付完成后本页会自动跳转。';
    if (qrWrap) qrWrap.hidden = !data.hasQr;
    if (appBtn) appBtn.hidden = true;
    if (btn) {
      btn.textContent = '复制支付链接';
      btn.addEventListener('click', copyScanLink);
    }
    if (copyBtn) {
      copyBtn.hidden = false;
      copyBtn.addEventListener('click', copyScanLink);
    }
  })();`;
}

export function renderWechatLaunchScript(): string {
  return `(function () {
    var raw = document.getElementById('pay-data');
    if (!raw) return;
    var data = JSON.parse(raw.textContent || '{}');
    var ua = navigator.userAgent || '';
    var inWechat = /MicroMessenger/i.test(ua);
    var isMobile = /Mobile|iPhone|iPod|Android|Windows Phone|BlackBerry/i.test(ua);
    var title = document.getElementById('title');
    var hint = document.getElementById('hint');
    var openBtn = document.getElementById('open-btn');
    var copyBtn = document.getElementById('copy-btn');
    var status = document.getElementById('status');
    var qrWrap = document.getElementById('qr-wrap');
    var leftPage = false;
${renderBridgeTelemetryHelper()}
${renderLoadTimingHelper()}
${renderBridgeLoadReport("'wechat_deeplink'")}

    function markCashierLeft() {
      if (leftPage) return;
      leftPage = true;
      reportStage('bridge_to_cashier', 'succeeded', Date.now() - pageStart, 'wechat_deeplink');
    }

    function copyPageLink() {
      var text = data.scanUrl || window.location.href;
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(function () {
          if (status) status.textContent = '链接已复制，请用手机浏览器打开后继续微信支付。';
        }, function () {
          if (status) status.textContent = '请手动复制浏览器地址栏链接并在手机浏览器中打开。';
        });
        return;
      }
      if (status) status.textContent = '请手动复制浏览器地址栏链接并在手机浏览器中打开。';
    }
    function enableCopyMode(heading, desc) {
      if (title) title.textContent = heading;
      if (hint) hint.textContent = desc;
      if (openBtn) openBtn.style.display = 'none';
      if (copyBtn) {
        copyBtn.hidden = false;
        copyBtn.addEventListener('click', copyPageLink);
      }
    }

    if (inWechat) {
      reportStage('bridge_to_cashier', 'blocked', Date.now() - pageStart, 'wechat_deeplink');
      enableCopyMode('请在系统浏览器中打开', '请点击微信右上角「⋯」，选择「在浏览器打开」，或复制链接到 Safari / 手机浏览器继续支付。');
      return;
    }
    if (!isMobile) {
      reportStage('bridge_to_cashier', 'succeeded', Date.now() - pageStart, 'desktop_qr');
      if (data.hasQr) {
        if (title) title.textContent = '请扫码支付';
        if (hint) hint.textContent = '请使用手机微信扫描下方二维码，在手机浏览器打开后继续支付。';
        if (qrWrap) qrWrap.hidden = false;
        if (openBtn) openBtn.style.display = 'none';
        if (copyBtn) {
          copyBtn.hidden = false;
          copyBtn.addEventListener('click', copyPageLink);
        }
        return;
      }
      enableCopyMode('请在手机浏览器中打开', '微信支付需要在手机端拉起微信 App，请复制此链接到手机浏览器打开。');
      return;
    }
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'hidden') markCashierLeft();
    });
    window.addEventListener('pagehide', markCashierLeft);
    if (openBtn) {
      openBtn.addEventListener('click', function () {
        reportStage('bridge_to_cashier', 'manual_tap', Date.now() - pageStart, 'wechat_deeplink');
      });
    }
    if (data.deeplink) window.location.href = data.deeplink;
    setTimeout(function () {
      if (!leftPage && !document.hidden) {
        reportStage('bridge_to_cashier', 'stalled', Date.now() - pageStart, 'wechat_deeplink');
      }
    }, 3000);
  })();`;
}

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
