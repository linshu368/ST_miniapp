/**
 * 支付桥接页内嵌脚本。
 * 与 payment-bridge-page.ts 分离以控制单文件复杂度，零外部依赖。
 */

/** 中转页与回跳页共用的上报函数；依赖页面脚本里已声明的 data.telemetryUrl / data.telemetryToken。 */
export function renderBridgeTelemetryHelper(): string {
  return `    var pageStart = Date.now();
    var sentKeys = {};
    var preferKeepaliveFetch = /iPhone|iPad|iPod/i.test(navigator.userAgent || '');
    function sendKeepalive(payload) {
      try {
        if (typeof fetch !== 'function') return false;
        var req = fetch(data.telemetryUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
          body: payload,
          keepalive: true
        });
        if (req && typeof req.catch === 'function') req.catch(function () {});
        return true;
      } catch (e) { return false; }
    }
    function sendViaBeacon(payload) {
      try {
        return Boolean(navigator.sendBeacon && navigator.sendBeacon(data.telemetryUrl, payload));
      } catch (e) { return false; }
    }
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
      // iOS Safari 在紧跟自定义协议/外链跳转时容易丢弃 sendBeacon，优先走 keepalive fetch 保活。
      if (preferKeepaliveFetch) {
        if (sendKeepalive(payload)) return;
        sendViaBeacon(payload);
        return;
      }
      if (sendViaBeacon(payload)) return;
      sendKeepalive(payload);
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

function renderAlipayMobileScript(): string {
  return `      var isAndroid = /Android/i.test(ua);
      // Android 客户端优先直出 alipays://（不强绑 CATEGORY_BROWSABLE 与单一包名，且国产外部浏览器也能直接拉起），
      // 仅在缺失 appDeeplink 时回落 intent://。
      var androidDirectUrl = data.returnSurface === 'android' ? (data.appDeeplink || data.appIntentUrl) : null;
      var autoFallbackTried = false;
      function openAppDirect() {
        var target = androidDirectUrl || data.appDeeplink;
        if (!target) { openOfficialWap(); return; }
        launchMode = 'deeplink';
        window.location.href = target;
      }
      document.addEventListener('visibilitychange', function () {
        if (document.visibilityState === 'hidden') markCashierLeft();
      });
      window.addEventListener('pagehide', markCashierLeft);
      if (btn) {
        btn.addEventListener('click', function () {
          // Android 外部浏览器若已发起过慢 WAP，再点主按钮优先直唤支付宝 App，避免打断半途跳转后重跑慢 H5。
          if (isAndroid && (androidDirectUrl || (data.appDeeplink && !autoFallbackTried))) {
            reportStage('bridge_to_cashier', 'manual_tap', Date.now() - pageStart, 'deeplink');
            openAppDirect();
            return;
          }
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
      if (isAndroid && androidDirectUrl) {
        if (hint) hint.textContent = '正在直唤支付宝 App，如未自动弹出请点击下方按钮。';
        openAppDirect();
      } else {
        if (hint) {
          hint.textContent = data.wapPayUrl
            ? '正在前往支付宝官方收银台，如未自动跳转请点击下方按钮。'
            : '正在通过支付宝网关跳转，如超过 3 秒无响应请点击下方按钮重试。';
        }
        openOfficialWap();
      }
      setTimeout(function () {
        if (leftPage || document.hidden || !appBtn || appBtn.hidden) return;
        appBtn.classList.add('ready');
        if (hint) hint.textContent = '如未自动弹出支付宝，请点击蓝色按钮「直接唤起支付宝 App」付款。';
      }, isAndroid ? 1200 : 1800);
      // Android 外部浏览器若官方 WAP 超过 2.2s 仍卡在本页，自动切 alipays:// 直唤救回，减少 3s 卡顿弃单。
      if (isAndroid && !androidDirectUrl && data.wapPayUrl && data.appDeeplink) {
        setTimeout(function () {
          if (leftPage || document.hidden || autoFallbackTried) return;
          autoFallbackTried = true;
          openAppDirect();
        }, 2200);
      }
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
      }, 3000);`;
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
${renderAlipayMobileScript()}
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

function renderWechatMobileLaunchTail(): string {
  return `    var isAndroid = /Android/i.test(ua);
    var isPureChrome = isAndroid && /Chrome\\//i.test(ua) && !/MiuiBrowser|XiaoMi|HuaweiBrowser|HeyTapBrowser|VivoBrowser|MQQBrowser|QQBrowser|UCBrowser|Quark|BaiduBoxApp|baidubrowser|SamsungBrowser|EdgA|OPR|MicroMessenger|AlipayClient|AliApp\\(AP/i.test(ua);
    var returnBtn = document.getElementById('return-btn');
    var intentApplied = false;
    function applyIntentFallback() {
      if (!isAndroid || !data.intentUrl || !openBtn || intentApplied) return;
      intentApplied = true;
      launchMode = 'wechat_intent';
      openBtn.setAttribute('href', data.intentUrl);
    }
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'hidden') markCashierLeft();
    });
    window.addEventListener('pagehide', markCashierLeft);
    if (openBtn) {
      openBtn.addEventListener('click', function () {
        if (isPureChrome && data.intentUrl) applyIntentFallback();
        reportStage('bridge_to_cashier', 'manual_tap', Date.now() - pageStart, launchMode);
        if (isAndroid && data.intentUrl && !intentApplied) {
          setTimeout(function () {
            if (leftPage || document.hidden) return;
            applyIntentFallback();
            if (hint) hint.textContent = '如仍未弹出微信，请再次点击绿色按钮重试，或点击下方返回改用支付宝。';
          }, 1500);
        }
      });
    }
    if (data.deeplink) window.location.href = data.deeplink;
    // 部分 Android 浏览器会拦截无手势自动 scheme 跳转；1.2s 仍在前台时立刻高亮手动直唤按钮。
    setTimeout(function () {
      if (leftPage || document.hidden || !openBtn) return;
      openBtn.classList.add('ready');
      if (isPureChrome && data.intentUrl) applyIntentFallback();
      if (hint) {
        hint.textContent = isAndroid
          ? '浏览器拦截了自动跳转，请点击上方按钮「立即打开微信支付」继续付款。'
          : '如未自动弹出微信，请点击上方按钮「立即打开微信支付」继续付款。';
      }
    }, 1200);
    setTimeout(function () {
      if (leftPage || document.hidden) return;
      reportStage('bridge_to_cashier', 'stalled', Date.now() - pageStart, launchMode);
      if (isAndroid && data.intentUrl) applyIntentFallback();
      if (hint) {
        hint.textContent = isAndroid
          ? '未能自动拉起微信：请点击上方按钮手动打开，或关闭 VPN 全局模式；也可返回改用支付宝支付。'
          : '如仍未弹出微信，请点击上方按钮手动打开，或返回改用支付宝支付。';
      }
      if (returnBtn) {
        returnBtn.textContent = '拉不起微信？返回改用支付宝';
      }
    }, 3000);`;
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
    var launchMode = 'wechat_deeplink';
    var leftPage = false;
${renderBridgeTelemetryHelper()}
${renderLoadTimingHelper()}
${renderBridgeLoadReport("'wechat_deeplink'")}

    function markCashierLeft() {
      if (leftPage) return;
      leftPage = true;
      reportStage('bridge_to_cashier', 'succeeded', Date.now() - pageStart, launchMode);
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
${renderWechatMobileLaunchTail()}
  })();`;
}
