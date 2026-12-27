/**
 * 支付回跳页。浏览器回跳只负责把人送回去，不作为入账依据。
 *
 * 支付宝和微信的内置浏览器都会拦截 tg://，且直接打开 https://t.me 容易落到无登录态网页版。
 * 内置钱包浏览器先拉起系统浏览器打开本页的 external=1；系统/普通浏览器再通过 https://t.me
 * 深链唤起 Telegram；网页版回到配置好的 WEB_ORIGIN 订单页。
 */

import {
  renderReturnTelemetryScript,
  type ReturnPageTelemetry,
} from './payment-return-telemetry-script.js';

const START_PARAM_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

export function paymentReturnStartParam(orderId: string | null): string {
  const param = orderId ? `payment_return_${orderId}` : 'payment_return';
  return START_PARAM_PATTERN.test(param) ? param : 'payment_return';
}

export function telegramReturnTargets(input: {
  botUsername: string;
  shortName: string;
  orderId: string | null;
}): { webUrl: string; appUrl: string } {
  const start = paymentReturnStartParam(input.orderId);
  const webUrl = new URL(`https://t.me/${input.botUsername}/${input.shortName}`);
  webUrl.searchParams.set('startapp', start);
  const appQuery = new URLSearchParams({
    domain: input.botUsername,
    appname: input.shortName,
    startapp: start,
  });
  return {
    webUrl: webUrl.toString(),
    appUrl: `tg://resolve?${appQuery.toString()}`,
  };
}

/** 系统浏览器打开的回跳地址。不要把 t.me 交给支付宝或微信内置浏览器。 */
export function externalPaymentReturnUrl(returnUrl: string, orderId: string | null): string | null {
  try {
    const url = new URL(returnUrl);
    if (url.protocol !== 'https:' || url.username || url.password) return null;
    if (orderId) url.searchParams.set('order_id', orderId);
    url.searchParams.set('external', '1');
    return url.toString();
  } catch {
    return null;
  }
}

export function renderWalletHandoffPage(input: {
  externalUrl: string;
  wallet: 'alipay' | 'wechat';
  paid?: boolean;
  telegramUrl?: string;
  telemetry?: ReturnPageTelemetry;
}): string {
  const copyTarget = input.telegramUrl || input.externalUrl;
  return renderReturnPage({
    badge: input.paid ? '✓ 支付成功' : undefined,
    title: input.paid ? '支付成功，已到账' : '支付已提交',
    body: input.paid
      ? '星尘/会员已确认到账！请点击左上角返回原浏览器，或直接切换回 Telegram 查看。'
      : '支付已提交。支付宝/微信内置页面限制直接跳转 Telegram，请点击左上角返回浏览器，或直接切换回 Telegram 查看结果。',
    primaryLabel: '',
    primaryHref: '',
    extraButtons: `<button id="copy-btn" type="button" class="btn primary" data-copy="${escapeHtml(copyTarget)}">复制返回 Telegram 链接</button>
  <button id="close-btn" type="button" class="btn secondary">关闭当前页面</button>
  <p class="sub" id="feedback"></p>`,
    script: walletUtilityScript(input.wallet, input.externalUrl),
    telemetry: input.telemetry,
  });
}

/**
 * 外部系统浏览器回跳页：优先使用 tg:// 直唤官方 Telegram，避免把用户带去 t.me 网页卡死；
 * 同时提供复制 https://t.me 链接与清晰提示，兼容第三方 Telegram 客户端直接切回查看。
 */
export function renderTelegramLaunchPage(targets: {
  webUrl: string;
  appUrl?: string;
  paid?: boolean;
  telemetry?: ReturnPageTelemetry;
}): string {
  const launchHref = targets.appUrl || targets.webUrl;
  return renderReturnPage({
    badge: targets.paid ? '✓ 支付成功' : undefined,
    title: targets.paid ? '支付成功，已到账' : '返回 Telegram',
    body: targets.paid
      ? '星尘/会员已确认到账！请点击下方按钮返回 Telegram，或直接从后台切回 Telegram 查看。'
      : '支付已经提交。请点击下方按钮返回 Telegram，或直接从后台切回 Telegram 查看结果。',
    primaryLabel: '打开 Telegram App',
    primaryHref: launchHref,
    extraButtons: `<button id="copy-btn" type="button" class="btn secondary" data-copy="${escapeHtml(targets.webUrl)}">复制返回链接</button>
  <p class="sub" id="feedback">如提示无法打开（常见于第三方 Telegram 客户端或未安装官方版），直接手动切回 Telegram 即可，星尘已到账无需重复支付。</p>`,
    script: telegramOpenScript(targets.webUrl),
    telemetry: targets.telemetry,
  });
}

export function renderWebReturnPage(target: string): string {
  return renderReturnPage({
    title: '返回订单',
    body: '支付已经提交。正在回到网页版订单页。',
    primaryLabel: '返回订单',
    primaryHref: target,
    script: webOpenScript(),
  });
}

export function androidReturnTargets(
  orderId: string | null,
  fallbackUrl?: string | null
): {
  deepLink: string;
  intentUrl: string;
} {
  const query = orderId ? `?order_id=${encodeURIComponent(orderId)}` : '';
  const safeFallback = safeHttpsFallbackUrl(fallbackUrl);
  const fallbackPart = safeFallback
    ? `S.browser_fallback_url=${encodeURIComponent(safeFallback)};`
    : '';
  return {
    deepLink: `mijing://payment-return${query}`,
    intentUrl: `intent://payment-return${query}#Intent;scheme=mijing;package=com.mijing.app;${fallbackPart}end`,
  };
}

export function renderAndroidReturnPage(targets: {
  deepLink: string;
  intentUrl: string;
  paid?: boolean;
  telemetry?: ReturnPageTelemetry;
}): string {
  return renderReturnPage({
    badge: targets.paid ? '✓ 支付成功' : undefined,
    title: targets.paid ? '支付成功，已到账' : '正在返回秘境 App',
    body: targets.paid
      ? '星尘/会员已确认到账！正在返回秘境 App，如未自动跳转请点击下方按钮。'
      : '支付已提交，正在返回秘境 App 查看结果。若未自动返回，请点击下方按钮。',
    primaryLabel: '',
    primaryHref: '',
    extraButtons: `<a id="android-open" class="btn primary" href="${escapeHtml(targets.deepLink)}" data-intent="${escapeHtml(targets.intentUrl)}">返回秘境 App</a>`,
    script: androidOpenScript(),
    telemetry: targets.telemetry,
  });
}

/** 支付宝/微信内置浏览器拦截自定义 Scheme：明确展示到账状态，主按钮直接调用 closeWebview/closeWindow，避免失效的 openInBrowser 误导用户。 */
export function renderAndroidWalletHandoffPage(input: {
  externalUrl: string;
  wallet: 'alipay' | 'wechat';
  paid: boolean;
  telemetry?: ReturnPageTelemetry;
}): string {
  return renderReturnPage({
    badge: input.paid ? '✓ 支付成功' : undefined,
    title: input.paid ? '支付成功，已到账' : '支付已提交',
    body: input.paid
      ? '星尘/会员已确认到账！请点击下方按钮关闭本页，直接切换回秘境 App 即可继续使用。'
      : '支付已提交！可直接切换回秘境 App 查看自动到账进度，或点击下方按钮关闭本页。',
    primaryLabel: '',
    primaryHref: '',
    extraButtons: `<button id="close-btn" type="button" class="btn primary">关闭本页，返回秘境 App</button>
  <button id="external-btn" type="button" class="btn secondary">在浏览器中返回秘境 App</button>
  <button id="copy-btn" type="button" class="btn secondary" data-copy="${escapeHtml(input.externalUrl)}">复制返回链接</button>
  <p class="sub" id="feedback"></p>`,
    script: walletUtilityScript(input.wallet, input.externalUrl, { autoOpenOutside: false }),
    telemetry: input.telemetry,
  });
}

/** 支付宝/微信内置浏览器没有用户在外部浏览器的登录 Cookie，展示结果态并引导切回原浏览器，同时提供真正可用的打开与复制按钮。 */
export function renderWebWalletReturnPage(input: {
  targetUrl: string;
  wallet: 'alipay' | 'wechat';
  paid: boolean;
  telemetry?: ReturnPageTelemetry;
}): string {
  return renderReturnPage({
    badge: input.paid ? '✓ 支付成功' : undefined,
    title: input.paid ? '支付成功，已到账' : '支付已提交',
    body: input.paid
      ? '星尘/会员已确认到账！请点击左上角返回原浏览器（Safari）查看，也可点击下方按钮打开或复制订单页链接。'
      : '支付结果正在确认中，请点击左上角返回原浏览器（Safari）查看，也可点击下方按钮打开或复制订单页链接。',
    primaryLabel: '打开订单页',
    primaryHref: input.targetUrl,
    extraButtons: `<button id="copy-btn" type="button" class="btn secondary" data-copy="${escapeHtml(input.targetUrl)}">复制订单页链接</button>
  <p class="sub" id="feedback"></p>`,
    script: walletUtilityScript(input.wallet, input.targetUrl),
    telemetry: input.telemetry,
  });
}

export function renderTelegramUnavailablePage(): string {
  return renderReturnPage({
    title: '返回 Telegram',
    body: '支付已经提交。请切回 Telegram，在订单页查看结果。',
    primaryLabel: '返回 Telegram',
    primaryHref: '',
    script: '',
  });
}

function renderReturnPage(input: {
  badge?: string;
  title: string;
  body: string;
  primaryLabel: string;
  primaryHref: string;
  extraButtons?: string;
  script: string;
  telemetry?: ReturnPageTelemetry;
}): string {
  const badge = input.badge ? `<p class="badge">${escapeHtml(input.badge)}</p>` : '';
  const link = input.primaryHref
    ? `<a id="open" class="btn primary" href="${escapeHtml(input.primaryHref)}">${escapeHtml(input.primaryLabel)}</a>`
    : '';
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="referrer" content="no-referrer">
<title>${escapeHtml(input.title)}</title>
<style>
  body{margin:0;font:16px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;background:#0f1115;color:#f5f5f5}
  main{max-width:28rem;margin:0 auto;padding:3rem 1.25rem}
  h1{margin:.25rem 0 .75rem;font-size:1.35rem}
  p{color:#c9cdd4}
  .badge{display:inline-block;margin:0 0 .5rem;padding:.25rem .75rem;border-radius:999px;background:rgba(7,193,96,.18);color:#4ade80;font-size:.85rem;font-weight:600}
  .btn{display:block;width:100%;box-sizing:border-box;margin-top:.85rem;padding:.9rem 1rem;border:0;border-radius:.75rem;font:600 1rem/1.2 inherit;text-align:center;text-decoration:none;cursor:pointer}
  .btn.primary{background:#2ea6ff;color:#fff}
  .btn.secondary{background:#242933;color:#f5f5f5}
  .sub{margin-top:1rem;font-size:.85rem;color:#8f96a3}
</style>
</head>
<body>
<main>
  ${badge}
  <h1>${escapeHtml(input.title)}</h1>
  <p id="desc">${escapeHtml(input.body)}</p>
  ${link}
  ${input.extraButtons ?? ''}
</main>
<script>
${input.script}
${renderReturnTelemetryScript(input.telemetry)}
</script>
</body>
</html>`;
}

/**
 * 新版支付宝/微信对未加白第三方域名会静默拒绝 openInBrowser/openUrlByExtBrowser：
 * 绝不调用 event.preventDefault() 吞掉用户点击，仅在页面加载时尝试一次外跳，同时确保复制与关闭按钮 100% 可用。
 */
function walletUtilityScript(
  wallet: 'alipay' | 'wechat',
  externalUrl: string,
  options: { autoOpenOutside?: boolean } = {}
): string {
  const autoOpenOutside = options.autoOpenOutside !== false;
  const safeExternal = JSON.stringify(externalUrl).replaceAll('<', '\\u003c');
  const tryExternal =
    wallet === 'alipay'
      ? `if (window.AlipayJSBridge && AlipayJSBridge.call) {
      AlipayJSBridge.call('openInBrowser', { url: externalUrl }, function () {});
      return true;
    }
    return false;`
      : `if (window.WeixinJSBridge && WeixinJSBridge.invoke) {
      WeixinJSBridge.invoke('openUrlByExtBrowser', { url: externalUrl }, function () {});
      return true;
    }
    return false;`;
  const closeAction =
    wallet === 'alipay'
      ? `if (window.AlipayJSBridge && AlipayJSBridge.call) { AlipayJSBridge.call('closeWebview'); return; }`
      : `if (window.WeixinJSBridge && WeixinJSBridge.call) { WeixinJSBridge.call('closeWindow'); return; }`;
  const ready = wallet === 'alipay' ? 'AlipayJSBridgeReady' : 'WeixinJSBridgeReady';
  return `(function () {
  var externalUrl = ${safeExternal};
  var feedback = document.getElementById('feedback');
  var externalBtn = document.getElementById('external-btn');
  var copyBtn = document.getElementById('copy-btn');
  var closeBtn = document.getElementById('close-btn');
  function setFeedback(msg) { if (feedback) feedback.textContent = msg; }
  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () {
        setFeedback('链接已复制，请粘贴到 Safari 或系统浏览器打开。');
      }, function () { fallbackCopy(text); });
      return;
    }
    fallbackCopy(text);
  }
  function fallbackCopy(text) {
    try {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      var ok = document.execCommand('copy');
      document.body.removeChild(ta);
      setFeedback(ok ? '链接已复制，请粘贴到 Safari 或系统浏览器打开。' : '请直接点击左上角返回原浏览器或切回 Telegram。');
    } catch (e) {
      setFeedback('请直接点击左上角返回原浏览器或切回 Telegram。');
    }
  }
  if (copyBtn) {
    copyBtn.addEventListener('click', function () {
      var target = copyBtn.getAttribute('data-copy') || externalUrl;
      if (target) copyText(target);
    });
  }
  if (closeBtn) {
    closeBtn.addEventListener('click', function () {
      try {
        ${closeAction}
      } catch (e) {}
      setTimeout(function () {
        if (document.visibilityState === 'visible') {
          setFeedback('请直接从手机多任务切换回秘境 App，余额与会员会自动刷新。');
        }
      }, 300);
    });
  }
  function tryOpenOutside() {
    ${tryExternal}
  }
  if (externalBtn) {
    externalBtn.addEventListener('click', function () {
      if (!tryOpenOutside()) {
        setFeedback('请点击右上角选择在浏览器打开，或直接切换回秘境 App 查看。');
      }
    });
  }
  ${autoOpenOutside ? `if (!tryOpenOutside()) document.addEventListener('${ready}', tryOpenOutside, false);` : ''}
})();`;
}

function webOpenScript(): string {
  return `(function () {
  var open = document.getElementById('open');
  if (open) location.replace(open.href);
})();`;
}

function androidOpenScript(): string {
  // 链接仅从页面 DOM 属性读取，不把订单号拼进脚本；所有安卓浏览器统一优先 mijing://，
  // 国产浏览器（小米/华为/OPPO/vivo 等）不自动追加 intent:// 避免打断系统确认弹窗，仅原生 Chrome 兜底 intent://。
  return `(function () {
  var open = document.getElementById('android-open') || document.getElementById('open');
  if (!open) return;
  var url = open.getAttribute('href');
  var intentUrl = open.getAttribute('data-intent');
  var ua = navigator.userAgent || '';
  var isAndroid = /Android/i.test(ua);
  var isPureChrome = isAndroid && /Chrome\\//i.test(ua) && !/MiuiBrowser|XiaoMi|HuaweiBrowser|HeyTapBrowser|VivoBrowser|MQQBrowser|QQBrowser|UCBrowser|Quark|BaiduBoxApp|baidubrowser|SamsungBrowser|EdgA|OPR|MicroMessenger|AlipayClient|AliApp\\(AP/i.test(ua);
  var alipay = /AlipayClient|AliApp\\(AP/i.test(ua);
  open.addEventListener('click', function () {
    if (isPureChrome && intentUrl) {
      open.setAttribute('href', intentUrl);
    }
  });
  if (url) location.replace(url);
  setTimeout(function () {
    if (document.hidden) return;
    if (alipay && window.AlipayJSBridge && AlipayJSBridge.call) {
      AlipayJSBridge.call('exitApp');
      return;
    }
    if (intentUrl && isPureChrome) location.replace(intentUrl);
  }, 900);
})();`;
}

function telegramOpenScript(webFallbackUrl: string): string {
  const safeWebUrl = JSON.stringify(webFallbackUrl).replaceAll('<', '\\u003c');
  // iOS Safari 下不自动 JS 跳转 tg:// 或 https://t.me（前者未注册时直接弹报错、后者绕过 Universal Link 落入 t.me 网页）；
  // 由用户手势点击打开，并在点击后未离开当前页时给出第三方客户端切回提示与一键复制。
  return `(function () {
  var open = document.getElementById('open');
  var copyBtn = document.getElementById('copy-btn');
  var feedback = document.getElementById('feedback');
  var webUrl = ${safeWebUrl};
  function setFeedback(msg) { if (feedback) feedback.textContent = msg; }
  function fallbackCopy(text) {
    try {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      var ok = document.execCommand('copy');
      document.body.removeChild(ta);
      setFeedback(ok ? '链接已复制，请直接切回 Telegram 查看。' : '请直接从手机后台切回 Telegram 查看最新余额。');
    } catch (e) {
      setFeedback('请直接从手机后台切回 Telegram 查看最新余额。');
    }
  }
  if (copyBtn) {
    copyBtn.addEventListener('click', function () {
      var target = copyBtn.getAttribute('data-copy') || webUrl;
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(target).then(function () {
          setFeedback('链接已复制，请直接切回 Telegram 查看。');
        }, function () { fallbackCopy(target); });
        return;
      }
      fallbackCopy(target);
    });
  }
  if (!open) return;
  open.addEventListener('click', function () {
    setTimeout(function () {
      if (document.visibilityState === 'visible') {
        setFeedback('未能自动唤起官方 Telegram，请直接从手机后台切回您正在使用的 Telegram 客户端查看，星尘已到账。');
      }
    }, 1200);
  });
  var ua = navigator.userAgent || '';
  var alipay = /AlipayClient|AliApp\\(AP/i.test(ua);
  var wechat = /MicroMessenger/i.test(ua);
  var isIOS = /iPhone|iPad|iPod/i.test(ua);
  if (alipay) {
    if (window.AlipayJSBridge && AlipayJSBridge.call) AlipayJSBridge.call('openInBrowser', { url: webUrl }, function () {});
    return;
  }
  if (wechat) {
    if (window.WeixinJSBridge && WeixinJSBridge.invoke) WeixinJSBridge.invoke('openUrlByExtBrowser', { url: webUrl }, function () {});
    return;
  }
  if (isIOS) return;
  window.location.href = open.href;
})();`;
}

function safeHttpsFallbackUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}
