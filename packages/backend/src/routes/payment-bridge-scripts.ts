/**
 * 支付桥接页内嵌脚本。
 * 与 payment-bridge-page.ts 分离以控制单文件复杂度，零外部依赖。
 */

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

    function submitForm(target) {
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
    }

    function openOfficialWap() {
      if (data.wapPayUrl) { window.location.href = data.wapPayUrl; return; }
      submitForm('_self');
    }

    function copyScanLink() {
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
    }

    if (inWechat) {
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
      if (btn) btn.addEventListener('click', openOfficialWap);
      if (hint) hint.textContent = '正在前往支付宝官方收银台，如未自动跳转请点击下方按钮。';
      openOfficialWap();
      // 若浏览器拦截了自动跳或用户切回仍停留在桥接页，提权原生 App 直唤按钮减少犹豫与重试耗时。
      setTimeout(function () {
        if (document.hidden || !appBtn || appBtn.hidden) return;
        appBtn.classList.add('ready');
        if (hint) hint.textContent = '如未自动弹出支付宝，请点击蓝色按钮「直接唤起支付宝 App」付款。';
      }, 1800);
      return;
    }

    // PC：展示真实二维码（服务端 SVG），不再把手机 WAP 页塞进 iframe 假装扫码。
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
      enableCopyMode('请在系统浏览器中打开', '请点击微信右上角「⋯」，选择「在浏览器打开」，或复制链接到 Safari / 手机浏览器继续支付。');
      return;
    }
    if (!isMobile) {
      if (data.hasQr) {
        if (title) title.textContent = '请扫码支付';
        if (hint) hint.textContent = '请使用手机微信扫描下方二维码，在手机浏览器打开后继续支付。';
        if (qrWrap) qrWrap.hidden = false;
        if (openBtn) {
          openBtn.style.display = 'none';
        }
        if (copyBtn) {
          copyBtn.hidden = false;
          copyBtn.addEventListener('click', copyPageLink);
        }
        return;
      }
      enableCopyMode('请在手机浏览器中打开', '微信支付需要在手机端拉起微信 App，请复制此链接到手机浏览器打开。');
      return;
    }
    if (data.deeplink) window.location.href = data.deeplink;
  })();`;
}

function renderReturnPaidHelpers(): string {
  return `    function showPaidForManualTap() {
      if (titleEl) titleEl.textContent = '支付成功，已到账';
      if (hintEl) hintEl.textContent = '星尘/会员已确认到账！请点击下方蓝色按钮返回 Telegram。';
      ['open-btn', 'app-btn', 'copy-btn'].forEach(function (id) {
        var el = document.getElementById(id);
        if (el) el.hidden = true;
      });
      if (returnBtn) { returnBtn.textContent = '点击返回 Telegram'; returnBtn.classList.add('ready'); }
      setStatus('如使用第三方 Telegram 客户端，可直接手动切换回 Telegram 查看。');
    }
    function handlePaid() {
      redirected = true;
      stopPoll();
      // iOS Safari 通过 JS location.replace 跳 https://t.me 不会触发 Universal Link，交由用户手势点击。
      if (isIOS && data.returnSurface === 'telegram') { showPaidForManualTap(); return; }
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
    var wasHidden = false;
    var polling = false;
    var inFlight = false;
    var needsImmediate = false;
    var redirected = false;
    var timer = null;
    var remaining = 0;
    var fastChecks = 0;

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
        if (document.visibilityState === 'hidden') { wasHidden = true; return; }
        if (wasHidden) resumePolling(22, 6, true);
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
