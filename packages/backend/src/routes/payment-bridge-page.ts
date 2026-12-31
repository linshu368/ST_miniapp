/**
 * 自有域名支付桥接托管页。
 * 零外部脚本/样式依赖，避免受限网络在第三方中转页超时；负责拉起支付宝/微信并在用户切回或 PC 扫码付完后自动跳回 TG/Web/Android 对应订单页。
 */

import type { PaymentBridgePayload } from '../infrastructure/payment/payment-checkout-bridge.js';
import { renderPaymentQrSvg } from './payment-bridge-qr.js';
import { renderReturnWatcherScript } from './payment-bridge-return-script.js';
import { renderAlipayLaunchScript, renderWechatLaunchScript } from './payment-bridge-scripts.js';

type AlipayFormPayload = Extract<PaymentBridgePayload, { kind: 'alipay_form' }>;
type WechatDeeplinkPayload = Extract<PaymentBridgePayload, { kind: 'wechat_deeplink' }>;

export interface BridgeReturnContext {
  statusUrl?: string;
  returnUrl?: string | null;
  androidIntentUrl?: string | null;
  returnLabel?: string;
  returnSurface?: 'telegram' | 'web' | 'android';
  alreadyPaid?: boolean;
  /** PC 扫码目标：支付宝优先官方 WAP 链接，否则为本桥接页绝对地址。 */
  scanUrl?: string | null;
  /** 无状态加密桥接票据，供桥接页向 /api/payment/telemetry 上报阶段计时。 */
  telemetryToken?: string | null;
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
  const androidIntentUrl = returnCtx.androidIntentUrl ?? null;
  const embedded = safeJsonForScript({
    returnUrl,
    androidIntentUrl,
    returnSurface: returnCtx.returnSurface ?? 'telegram',
  });
  const intentAttr = androidIntentUrl ? ` data-intent="${escapeHtml(androidIntentUrl)}"` : '';
  const action = returnUrl
    ? `<a id="return-btn" class="btn ready" href="${escapeHtml(returnUrl)}"${intentAttr}>${escapeHtml(label)}</a>`
    : '';
  const desc =
    returnCtx.returnSurface === 'telegram'
      ? '星尘/会员已确认到账！请点击下方按钮返回 Telegram，如使用第三方客户端可直接切换回 Telegram 查看。'
      : returnCtx.returnSurface === 'android'
        ? '星尘/会员已确认到账！正在返回秘境 App，如未自动跳转请点击下方按钮。'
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
    var ua = navigator.userAgent || '';
    var isIOS = /iPhone|iPad|iPod/i.test(ua);
    var isPureChrome = /Android/i.test(ua) && /Chrome\\//i.test(ua) && !/MiuiBrowser|XiaoMi|HuaweiBrowser|HeyTapBrowser|VivoBrowser|MQQBrowser|QQBrowser|UCBrowser|Quark|BaiduBoxApp|baidubrowser|SamsungBrowser|EdgA|OPR|MicroMessenger|AlipayClient|AliApp\\(AP/i.test(ua);
    var btn = document.getElementById('return-btn');
    if (btn && data.returnSurface === 'android' && isPureChrome && data.androidIntentUrl) {
      btn.addEventListener('click', function () { btn.setAttribute('href', data.androidIntentUrl); });
    }
    // iOS Safari 通过 JS location.replace 跳 https://t.me 不会触发 Universal Link，必须保留给用户手势点击。
    if (isIOS && data.returnSurface === 'telegram') return;
    if (data.returnSurface === 'android') {
      // 国产安卓浏览器（小米/华为/OPPO/vivo 等）统一优先 mijing:// 且不追加自动 intent://，避免打断系统确认弹窗或报错；
      // 仅原生 Chrome 在 900ms 仍停留本页时回退 intent://。
      window.location.replace(data.returnUrl);
      if (isPureChrome && data.androidIntentUrl) {
        setTimeout(function () { if (!document.hidden) window.location.replace(data.androidIntentUrl); }, 900);
      }
      return;
    }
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
    appIntentUrl: payload.appIntentUrl ?? null,
    scanUrl,
    statusUrl: returnCtx.statusUrl ?? null,
    returnUrl: returnCtx.returnUrl ?? null,
    androidIntentUrl: returnCtx.androidIntentUrl ?? null,
    returnSurface: returnCtx.returnSurface ?? 'telegram',
    watchOnDesktop: true,
    hasQr: Boolean(qrSvg),
    telemetryUrl: returnCtx.telemetryToken ? '/api/payment/telemetry' : null,
    telemetryToken: returnCtx.telemetryToken ?? null,
  });

  // 优先走官方 WAP 收银台（唤起支付宝原生 SafePay 且 Safari 可自动回跳 return_url），
  // 避免 alipays://appId=20000067 把用户困在支付宝内置浏览器并触发「您即将离开支付宝」拦截页。
  const primaryButton = payload.wapPayUrl
    ? `<button id="open-btn" type="button" class="btn alipay">立即打开支付宝</button>
  ${payload.appDeeplink ? `<a id="app-btn" class="btn secondary" href="${escapeHtml(payload.appDeeplink)}">直接唤起支付宝 App</a>` : ''}`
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

  return renderShell({
    title: '正在前往支付宝',
    body,
    preconnectOrigin: safeHttpsOrigin(payload.wapPayUrl ?? payload.action),
  });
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
    intentUrl: payload.intentUrl ?? null,
    scanUrl,
    statusUrl: returnCtx.statusUrl ?? null,
    returnUrl: returnCtx.returnUrl ?? null,
    androidIntentUrl: returnCtx.androidIntentUrl ?? null,
    returnSurface: returnCtx.returnSurface ?? 'telegram',
    watchOnDesktop: Boolean(qrSvg),
    hasQr: Boolean(qrSvg),
    telemetryUrl: returnCtx.telemetryToken ? '/api/payment/telemetry' : null,
    telemetryToken: returnCtx.telemetryToken ?? null,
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
  const intentAttr = returnCtx.androidIntentUrl
    ? ` data-intent="${escapeHtml(returnCtx.androidIntentUrl)}"`
    : '';
  return `<a id="return-btn" class="btn secondary" href="${escapeHtml(returnCtx.returnUrl)}"${intentAttr}>我已完成支付，${escapeHtml(label)}</a>`;
}

function renderShell(input: {
  title: string;
  body: string;
  preconnectOrigin?: string | null;
}): string {
  const preconnect = input.preconnectOrigin
    ? `\n<link rel="dns-prefetch" href="${escapeHtml(input.preconnectOrigin)}">\n<link rel="preconnect" href="${escapeHtml(input.preconnectOrigin)}" crossorigin>`
    : '';
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="referrer" content="no-referrer">${preconnect}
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

function safeHttpsOrigin(rawUrl: string | undefined): string | null {
  if (!rawUrl) return null;
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'https:' ? parsed.origin : null;
  } catch {
    return null;
  }
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}
