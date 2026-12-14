/**
 * 自有域名支付桥接托管页。
 * 零外部脚本/样式依赖，避免受限网络在第三方中转页超时；负责拉起支付宝/微信并在用户切回或 PC 扫码付完后自动跳回 TG/Web 对应订单页。
 */

import type { PaymentBridgePayload } from '../infrastructure/payment/payment-checkout-bridge.js';

type AlipayFormPayload = Extract<PaymentBridgePayload, { kind: 'alipay_form' }>;
type WechatDeeplinkPayload = Extract<PaymentBridgePayload, { kind: 'wechat_deeplink' }>;

export interface BridgeReturnContext {
  statusUrl?: string;
  returnUrl?: string | null;
  returnLabel?: string;
}

export function renderPaymentBridgePage(
  payload: PaymentBridgePayload,
  returnCtx: BridgeReturnContext = {}
): string {
  if (payload.kind === 'alipay_form') {
    return renderAlipayBridgePage(payload, returnCtx);
  }
  return renderWechatBridgePage(payload, returnCtx);
}

export function renderBridgeExpiredPage(): string {
  return renderShell({
    title: '支付链接已失效',
    body: `<h1>支付链接已失效</h1>
  <p class="desc">该支付链接已过期或无效。请返回原页面查看订单状态，如需继续支付请重新发起订单。</p>`,
  });
}

function renderAlipayBridgePage(
  payload: AlipayFormPayload,
  returnCtx: BridgeReturnContext
): string {
  const amount = formatYuan(payload.amountCents);
  const embedded = safeJsonForScript({
    action: payload.action,
    method: payload.method,
    charset: payload.charset,
    fields: payload.fields,
    wapPayUrl: payload.wapPayUrl ?? null,
    appDeeplink: payload.appDeeplink ?? null,
    statusUrl: returnCtx.statusUrl ?? null,
    returnUrl: returnCtx.returnUrl ?? null,
    watchOnDesktop: true,
  });

  const primaryButton = payload.appDeeplink
    ? `<a id="open-btn" class="btn alipay" href="${escapeHtml(payload.appDeeplink)}">立即打开支付宝</a>
  <button id="browser-btn" type="button" class="btn secondary">在浏览器中继续支付</button>`
    : `<button id="open-btn" type="button" class="btn alipay">立即打开支付宝</button>`;
  const returnButton = renderReturnButton(returnCtx);

  const body = `<h1>正在前往支付宝</h1>
  <p class="amount">¥${escapeHtml(amount)}</p>
  <p class="desc" id="hint">正在安全连接支付宝，请稍候…</p>
  <div id="qr-wrap" class="qr-wrap" hidden>
    <iframe id="alipay-iframe" name="alipay-iframe" referrerpolicy="no-referrer"></iframe>
  </div>
  ${primaryButton}
  ${returnButton}
  <p class="sub" id="status">支付完成后切回本页将自动跳转，也可直接点击上方按钮返回。</p>
  <script id="pay-data" type="application/json">${embedded}</script>
  <script>${renderAlipayLaunchScript()}</script>
  <script>${renderReturnWatcherScript()}</script>`;

  return renderShell({ title: '正在前往支付宝', body });
}

function renderWechatBridgePage(
  payload: WechatDeeplinkPayload,
  returnCtx: BridgeReturnContext
): string {
  const amount = formatYuan(payload.amountCents);
  const embedded = safeJsonForScript({
    deeplink: payload.deeplink,
    statusUrl: returnCtx.statusUrl ?? null,
    returnUrl: returnCtx.returnUrl ?? null,
    watchOnDesktop: false,
  });
  const returnButton = renderReturnButton(returnCtx);

  const body = `<h1 id="title">正在打开微信支付</h1>
  <p class="amount">¥${escapeHtml(amount)}</p>
  <p class="desc" id="hint">如未自动弹出微信，请点击下方按钮继续支付。</p>
  <a id="open-btn" class="btn wechat" href="${escapeHtml(payload.deeplink)}">立即打开微信支付</a>
  <button id="copy-btn" type="button" class="btn secondary" hidden>复制支付链接</button>
  ${returnButton}
  <p class="sub" id="status">支付完成后切回本页将自动跳转，也可直接点击上方按钮返回。</p>
  <script id="pay-data" type="application/json">${embedded}</script>
  <script>${renderWechatLaunchScript()}</script>
  <script>${renderReturnWatcherScript()}</script>`;

  return renderShell({ title: '正在打开微信支付', body });
}

function renderReturnButton(returnCtx: BridgeReturnContext): string {
  if (!returnCtx.returnUrl) return '';
  const label = returnCtx.returnLabel || '返回原页面';
  return `<a id="return-btn" class="btn secondary" href="${escapeHtml(returnCtx.returnUrl)}">我已完成支付，${escapeHtml(label)}</a>`;
}

function renderAlipayLaunchScript(): string {
  return `(function () {
    var raw = document.getElementById('pay-data');
    if (!raw) return;
    var data = JSON.parse(raw.textContent || '{}');
    var isMobile = /Mobile|iPhone|iPod|Android|Windows Phone|BlackBerry/i.test(navigator.userAgent || '');
    var btn = document.getElementById('open-btn');
    var browserBtn = document.getElementById('browser-btn');
    var hint = document.getElementById('hint');
    var qrWrap = document.getElementById('qr-wrap');
    var iframe = document.getElementById('alipay-iframe');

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

    function openInBrowser() {
      if (data.wapPayUrl) { window.location.href = data.wapPayUrl; return; }
      submitForm('_self');
    }

    if (browserBtn) browserBtn.addEventListener('click', openInBrowser);
    if (btn && !data.appDeeplink) btn.addEventListener('click', function () { submitForm('_self'); });

    if (isMobile) {
      if (data.appDeeplink) {
        if (hint) hint.textContent = '如未自动弹出支付宝 App，请点击下方按钮继续支付。';
        window.location.href = data.appDeeplink;
      } else {
        submitForm('_self');
      }
    } else {
      if (qrWrap) qrWrap.hidden = false;
      if (hint) hint.textContent = '请使用手机支付宝扫描下方二维码，支付完成后本页会自动跳转。';
      if (data.appDeeplink && btn) btn.style.display = 'none';
      if (data.wapPayUrl && iframe) iframe.src = data.wapPayUrl;
      else submitForm('alipay-iframe');
    }
  })();`;
}

function renderWechatLaunchScript(): string {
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

    function enableCopyMode(heading, desc) {
      if (title) title.textContent = heading;
      if (hint) hint.textContent = desc;
      if (openBtn) openBtn.style.display = 'none';
      if (copyBtn) {
        copyBtn.hidden = false;
        copyBtn.addEventListener('click', function () {
          var url = window.location.href;
          if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(url).then(function () {
              if (status) status.textContent = '链接已复制，请粘贴到 Safari 或手机浏览器中打开。';
            }, function () {
              if (status) status.textContent = '请手动复制浏览器地址栏链接并在手机浏览器中打开。';
            });
          } else if (status) {
            status.textContent = '请手动复制浏览器地址栏链接并在手机浏览器中打开。';
          }
        });
      }
    }

    if (inWechat) {
      enableCopyMode('请在系统浏览器中打开', '请点击微信右上角「⋯」，选择「在浏览器打开」，或复制链接到 Safari / 手机浏览器继续支付。');
      return;
    }
    if (!isMobile) {
      enableCopyMode('请在手机浏览器中打开', '微信支付需要在手机端拉起微信 App，请复制此链接到手机浏览器打开。');
      return;
    }
    if (data.deeplink) window.location.href = data.deeplink;
  })();`;
}

function renderReturnWatcherScript(): string {
  return `(function () {
    var raw = document.getElementById('pay-data');
    if (!raw) return;
    var data = JSON.parse(raw.textContent || '{}');
    if (!data.statusUrl || !data.returnUrl) return;
    var ua = navigator.userAgent || '';
    var isMobile = /Mobile|iPhone|iPod|Android|Windows Phone|BlackBerry/i.test(ua);
    var statusEl = document.getElementById('status');
    var returnBtn = document.getElementById('return-btn');
    var launchedAt = Date.now();
    var polling = false;
    var redirected = false;
    var timer = null;

    function setStatus(text) { if (statusEl) statusEl.textContent = text; }
    function highlightReturn() { if (returnBtn) returnBtn.classList.add('ready'); }
    function stopPoll() { polling = false; if (timer) { clearTimeout(timer); timer = null; } }

    function poll(remaining, intervalMs) {
      if (redirected || remaining <= 0) { stopPoll(); return; }
      if (document.visibilityState === 'hidden') {
        timer = setTimeout(function () { poll(remaining, intervalMs); }, intervalMs);
        return;
      }
      fetch(data.statusUrl, { cache: 'no-store' })
        .then(function (r) { return r.ok ? r.json() : null; })
        .then(function (body) {
          var st = body && body.success && body.data ? body.data : null;
          if (st && st.paid) {
            redirected = true;
            stopPoll();
            setStatus('支付成功，正在返回…');
            window.location.replace(data.returnUrl);
            return;
          }
          if (st && (st.status === 'expired' || st.status === 'failed')) {
            stopPoll();
            setStatus('订单已关闭，可点击上方按钮返回查看。');
            return;
          }
          timer = setTimeout(function () { poll(remaining - 1, intervalMs); }, intervalMs);
        })
        .catch(function () {
          timer = setTimeout(function () { poll(remaining - 1, intervalMs); }, intervalMs);
        });
    }

    function onReturnVisible() {
      if (redirected || polling) return;
      if (document.visibilityState === 'hidden') return;
      if (Date.now() - launchedAt < 1500) return;
      polling = true;
      highlightReturn();
      setStatus('正在确认支付结果，确认到账后将自动跳转…');
      poll(12, 2500);
    }

    if (isMobile) {
      document.addEventListener('visibilitychange', onReturnVisible);
      window.addEventListener('pageshow', onReturnVisible);
      window.addEventListener('focus', onReturnVisible);
    } else if (data.watchOnDesktop) {
      polling = true;
      timer = setTimeout(function () { poll(100, 3000); }, 3000);
    }
  })();`;
}

function renderShell(input: { title: string; body: string }): string {
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="referrer" content="no-referrer">
<title>${escapeHtml(input.title)}</title>
<style>
  body{margin:0;font:15px/1.55 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;background:#121014;color:#f3ede6}
  main{max-width:26rem;margin:0 auto;padding:3rem 1.25rem;text-align:center}
  h1{margin:0;font-size:1.25rem;font-weight:600}
  .amount{margin:.75rem 0 .25rem;font-size:1.75rem;font-weight:600;letter-spacing:-.02em}
  .desc{margin:.5rem 0 1.25rem;color:#b8afa9;font-size:.9rem}
  .sub{margin-top:1.25rem;color:#8e8480;font-size:.8rem}
  .qr-wrap{width:220px;height:220px;margin:0 auto 1.25rem;border-radius:.75rem;overflow:hidden;background:#fff}
  .qr-wrap iframe{width:220px;height:220px;border:0;display:block}
  .btn{display:block;width:100%;box-sizing:border-box;padding:.9rem 1rem;border:0;border-radius:.85rem;font:600 .95rem/1.2 inherit;color:#fff;text-decoration:none;cursor:pointer}
  .btn.alipay{background:#1677ff}
  .btn.wechat{background:#07c160}
  .btn.secondary{background:#2d2830;color:#f3ede6;margin-top:.75rem}
  .btn.secondary.ready{background:#2ea6ff;color:#fff}
</style>
</head>
<body>
<main>
  ${input.body}
</main>
</body>
</html>`;
}

function formatYuan(amountCents: number): string {
  const safe = Number.isFinite(amountCents) ? Math.max(0, Math.round(amountCents)) : 0;
  return (safe / 100).toFixed(2);
}

function safeJsonForScript(value: unknown): string {
  return JSON.stringify(value)
    .replaceAll('<', '\\u003c')
    .replaceAll('>', '\\u003e')
    .replaceAll('&', '\\u0026')
    .replaceAll('\u2028', '\\u2028')
    .replaceAll('\u2029', '\\u2029');
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}
