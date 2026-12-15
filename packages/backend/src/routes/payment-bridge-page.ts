/**
 * 自有域名支付桥接托管页。
 * 零外部脚本/样式依赖，避免受限网络在第三方中转页超时；负责拉起支付宝/微信并在用户切回或 PC 扫码付完后自动跳回 TG/Web 对应订单页。
 */

import type { PaymentBridgePayload } from '../infrastructure/payment/payment-checkout-bridge.js';
import { renderPaymentQrSvg } from './payment-bridge-qr.js';

type AlipayFormPayload = Extract<PaymentBridgePayload, { kind: 'alipay_form' }>;
type WechatDeeplinkPayload = Extract<PaymentBridgePayload, { kind: 'wechat_deeplink' }>;

export interface BridgeReturnContext {
  statusUrl?: string;
  returnUrl?: string | null;
  returnLabel?: string;
  returnSurface?: 'telegram' | 'web' | 'android';
  alreadyPaid?: boolean;
  /** PC 扫码目标：支付宝优先官方 WAP 链接，否则为本桥接页绝对地址。 */
  scanUrl?: string | null;
}

export function renderPaymentBridgePage(
  payload: PaymentBridgePayload,
  returnCtx: BridgeReturnContext = {}
): string {
  if (returnCtx.alreadyPaid) {
    return renderBridgePaidPage(returnCtx);
  }
  if (payload.kind === 'alipay_form') {
    return renderAlipayBridgePage(payload, returnCtx);
  }
  return renderWechatBridgePage(payload, returnCtx);
}

function renderBridgePaidPage(returnCtx: BridgeReturnContext): string {
  const label = returnCtx.returnLabel || '返回原页面';
  const returnUrl = returnCtx.returnUrl ?? null;
  const embedded = safeJsonForScript({
    returnUrl,
    returnSurface: returnCtx.returnSurface ?? 'telegram',
  });
  const action = returnUrl
    ? `<a id="return-btn" class="btn ready" href="${escapeHtml(returnUrl)}">${escapeHtml(label)}</a>`
    : '';
  const desc =
    returnCtx.returnSurface === 'telegram'
      ? '星尘/会员已确认到账！请点击下方按钮返回 Telegram，如使用第三方客户端可直接切换回 Telegram 查看。'
      : returnCtx.returnSurface === 'android'
        ? '星尘/会员已确认到账！正在返回秘境，如未自动跳转请点击下方按钮。'
        : '星尘/会员已确认到账！正在为您跳回订单页，如未自动跳转请点击下方按钮。';
  const body = `<p class="badge">✓ 支付成功</p>
  <h1 id="title">支付成功，已到账</h1>
  <p class="desc" id="hint">${escapeHtml(desc)}</p>
  ${action}
  <script id="paid-data" type="application/json">${embedded}</script>
  <script>(function () {
    var raw = document.getElementById('paid-data');
    if (!raw) return;
    var data = JSON.parse(raw.textContent || '{}');
    if (!data.returnUrl) return;
    var isIOS = /iPhone|iPad|iPod/i.test(navigator.userAgent || '');
    // iOS Safari 通过 JS location.replace 跳 https://t.me 不会触发 Universal Link，必须保留给用户手势点击。
    if (isIOS && data.returnSurface === 'telegram') return;
    window.location.replace(data.returnUrl);
  })();</script>`;
  return renderShell({ title: '支付成功', body });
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
  const scanUrl = returnCtx.scanUrl ?? payload.wapPayUrl ?? null;
  const qrSvg = scanUrl ? renderPaymentQrSvg(scanUrl) : null;
  const embedded = safeJsonForScript({
    action: payload.action,
    method: payload.method,
    charset: payload.charset,
    fields: payload.fields,
    wapPayUrl: payload.wapPayUrl ?? null,
    appDeeplink: payload.appDeeplink ?? null,
    scanUrl,
    statusUrl: returnCtx.statusUrl ?? null,
    returnUrl: returnCtx.returnUrl ?? null,
    returnSurface: returnCtx.returnSurface ?? 'telegram',
    watchOnDesktop: true,
    hasQr: Boolean(qrSvg),
  });

  // 优先走官方 WAP 收银台（唤起支付宝原生 SafePay 且 Safari 可自动回跳 return_url），
  // 避免 alipays://appId=20000067 把用户困在支付宝内置浏览器并触发「您即将离开支付宝」拦截页。
  const primaryButton = payload.wapPayUrl
    ? `<button id="open-btn" type="button" class="btn alipay">立即打开支付宝</button>
  ${payload.appDeeplink ? `<a id="app-btn" class="btn secondary" href="${escapeHtml(payload.appDeeplink)}">如未弹出，直接唤起支付宝 App</a>` : ''}`
    : `<button id="open-btn" type="button" class="btn alipay">立即打开支付宝</button>`;
  const returnButton = renderReturnButton(returnCtx);
  const qrBlock = qrSvg
    ? `<div id="qr-wrap" class="qr-wrap" hidden>${qrSvg}</div>
  <button id="copy-btn" type="button" class="btn secondary" hidden>复制支付链接</button>`
    : `<div id="qr-wrap" class="qr-wrap" hidden></div>
  <button id="copy-btn" type="button" class="btn secondary" hidden>复制支付链接</button>`;

  const body = `<h1 id="title">正在前往支付宝</h1>
  <p class="amount">¥${escapeHtml(amount)}</p>
  <p class="desc" id="hint">正在安全连接支付宝，请稍候…</p>
  ${qrBlock}
  ${primaryButton}
  ${returnButton}
  <p class="sub" id="status">支付完成后切回本页将自动确认，也可直接点击上方按钮返回。</p>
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
  const scanUrl = returnCtx.scanUrl ?? null;
  const qrSvg = scanUrl ? renderPaymentQrSvg(scanUrl) : null;
  const embedded = safeJsonForScript({
    deeplink: payload.deeplink,
    scanUrl,
    statusUrl: returnCtx.statusUrl ?? null,
    returnUrl: returnCtx.returnUrl ?? null,
    returnSurface: returnCtx.returnSurface ?? 'telegram',
    watchOnDesktop: Boolean(qrSvg),
    hasQr: Boolean(qrSvg),
  });
  const returnButton = renderReturnButton(returnCtx);
  const qrBlock = qrSvg
    ? `<div id="qr-wrap" class="qr-wrap" hidden>${qrSvg}</div>`
    : `<div id="qr-wrap" class="qr-wrap" hidden></div>`;

  const body = `<h1 id="title">正在打开微信支付</h1>
  <p class="amount">¥${escapeHtml(amount)}</p>
  <p class="desc" id="hint">如未自动弹出微信，请点击下方按钮继续支付。</p>
  ${qrBlock}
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

    if (isMobile) {
      if (btn) btn.addEventListener('click', openOfficialWap);
      if (hint) hint.textContent = '正在前往支付宝官方收银台，如未自动跳转请点击下方按钮。';
      openOfficialWap();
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

function renderReturnWatcherScript(): string {
  return `(function () {
    var raw = document.getElementById('pay-data');
    if (!raw) return;
    var data = JSON.parse(raw.textContent || '{}');
    if (!data.statusUrl || !data.returnUrl) return;
    var ua = navigator.userAgent || '';
    var isMobile = /Mobile|iPhone|iPod|Android|Windows Phone|BlackBerry/i.test(ua);
    var isIOS = /iPhone|iPad|iPod/i.test(ua);
    var titleEl = document.getElementById('title');
    var hintEl = document.getElementById('hint');
    var statusEl = document.getElementById('status');
    var returnBtn = document.getElementById('return-btn');
    var launchedAt = Date.now();
    var wasHidden = false;
    var polling = false;
    var redirected = false;
    var timer = null;

    function setStatus(text) { if (statusEl) statusEl.textContent = text; }
    function highlightReturn() { if (returnBtn) returnBtn.classList.add('ready'); }
    function stopPoll() { polling = false; if (timer) { clearTimeout(timer); timer = null; } }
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
      }
      setStatus('如使用第三方 Telegram 客户端，可直接手动切换回 Telegram 查看。');
    }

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
            // iOS Safari 通过 JS location.replace 跳 https://t.me 不会触发 Universal Link，反而打开 t.me 报错弹窗；
            // 切为清晰已到账态，让用户点击直链 <a href="https://t.me/..."> 走原生 Universal Link。
            if (isIOS && data.returnSurface === 'telegram') {
              showPaidForManualTap();
              return;
            }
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

    function startPolling(maxTries, intervalMs, announce) {
      if (redirected || polling) return;
      if (document.visibilityState === 'hidden') return;
      polling = true;
      if (announce) {
        highlightReturn();
        setStatus('正在确认支付结果，确认到账后将自动提示或跳转…');
      }
      poll(maxTries, intervalMs);
    }

    if (isMobile) {
      document.addEventListener('visibilitychange', function () {
        if (document.visibilityState === 'hidden') { wasHidden = true; return; }
        if (wasHidden) startPolling(16, 2000, true);
      });
      window.addEventListener('pageshow', function (event) {
        if (event && event.persisted) startPolling(16, 2000, true);
      });
      window.addEventListener('focus', function () {
        if (wasHidden || Date.now() - launchedAt >= 1500) startPolling(16, 2000, true);
      });
      // 兜底：若 Safari 返回时重建页面未触发 visibilitychange，3.5s 后仍自动静默查单。
      setTimeout(function () { startPolling(20, 3000, false); }, 3500);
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
  .qr-wrap{width:220px;height:220px;margin:0 auto 1.25rem;border-radius:.75rem;overflow:hidden;background:#fff;display:flex;align-items:center;justify-content:center}
  .qr-wrap svg{width:220px;height:220px;display:block}
  [hidden]{display:none !important}
  .badge{display:inline-block;margin:0 0 .75rem;padding:.25rem .75rem;border-radius:999px;background:rgba(7,193,96,.18);color:#4ade80;font-size:.85rem;font-weight:600}
  .btn{display:block;width:100%;box-sizing:border-box;padding:.9rem 1rem;border:0;border-radius:.85rem;font:600 .95rem/1.2 inherit;color:#fff;text-decoration:none;cursor:pointer}
  .btn.alipay{background:#1677ff}
  .btn.wechat{background:#07c160}
  .btn.secondary{background:#2d2830;color:#f3ede6;margin-top:.75rem}
  .btn.ready,.btn.secondary.ready{background:#2ea6ff;color:#fff}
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
