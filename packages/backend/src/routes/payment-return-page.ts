/**
 * 支付回跳页。浏览器回跳只负责把人送回去，不作为入账依据。
 *
 * 支付宝和微信的内置浏览器都会拦截 tg://，且直接打开 https://t.me 容易落到无登录态网页版。
 * 内置钱包浏览器先拉起系统浏览器打开本页的 external=1；系统/普通浏览器再通过 https://t.me
 * 深链唤起 Telegram；网页版回到配置好的 WEB_ORIGIN 订单页。
 */

const START_PARAM_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

export function paymentReturnStartParam(orderId: string | null): string {
  const param = orderId ? `payment_return_${orderId}` : 'payment_return';
  return START_PARAM_PATTERN.test(param) ? param : 'payment_return';
}

export function telegramReturnTargets(input: {
  botUsername: string;
  shortName: string;
  orderId: string | null;
}): { webUrl: string } {
  const start = paymentReturnStartParam(input.orderId);
  const webUrl = new URL(`https://t.me/${input.botUsername}/${input.shortName}`);
  webUrl.searchParams.set('startapp', start);
  return { webUrl: webUrl.toString() };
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
  });
}

export function renderTelegramLaunchPage(targets: { webUrl: string; paid?: boolean }): string {
  return renderReturnPage({
    badge: targets.paid ? '✓ 支付成功' : undefined,
    title: targets.paid ? '支付成功，已到账' : '返回 Telegram',
    body: targets.paid
      ? '星尘/会员已确认到账！请点击下方按钮返回 Telegram 查看。'
      : '支付已经提交。请点击下方按钮返回 Telegram，在订单页查看结果。',
    primaryLabel: '点击返回 Telegram',
    primaryHref: targets.webUrl,
    extraButtons: `<p class="sub" id="feedback">如点击后未自动跳转（或使用第三方 Telegram 客户端），请直接手动切换回 Telegram 查看。</p>`,
    script: telegramOpenScript(),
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

/** 支付宝/微信内置浏览器没有用户在外部浏览器的登录 Cookie，展示结果态并引导切回原浏览器，同时提供真正可用的打开与复制按钮。 */
export function renderWebWalletReturnPage(input: {
  targetUrl: string;
  wallet: 'alipay' | 'wechat';
  paid: boolean;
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
</script>
</body>
</html>`;
}

/**
 * 新版支付宝/微信对未加白第三方域名会静默拒绝 openInBrowser/openUrlByExtBrowser：
 * 绝不调用 event.preventDefault() 吞掉用户点击，仅在页面加载时尝试一次外跳，同时确保复制与关闭按钮 100% 可用。
 */
function walletUtilityScript(wallet: 'alipay' | 'wechat', externalUrl: string): string {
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
      ${closeAction}
      window.history.back();
    });
  }
  function tryOpenOutside() {
    ${tryExternal}
  }
  if (!tryOpenOutside()) document.addEventListener('${ready}', tryOpenOutside, false);
})();`;
}

function webOpenScript(): string {
  return `(function () {
  var open = document.getElementById('open');
  if (open) location.replace(open.href);
})();`;
}

function telegramOpenScript(): string {
  // 链接只从页面上的 https 地址读取，不把订单号拼进脚本。
  // iOS Safari 下 JS location.replace('https://t.me/...') 不会触发 Universal Link，反而打开 t.me 网页并弹出「网址无效」；
  // 因此 iOS 保留给用户直接点击 <a href="https://t.me/...">，由系统原生 Universal Link 唤起 Telegram。
  return `(function () {
  var open = document.getElementById('open');
  if (!open) return;
  var url = open.href;
  var ua = navigator.userAgent || '';
  var alipay = /AlipayClient|AliApp\\(AP/i.test(ua);
  var wechat = /MicroMessenger/i.test(ua);
  var isIOS = /iPhone|iPad|iPod/i.test(ua);
  function openAlipay() {
    if (!(window.AlipayJSBridge && AlipayJSBridge.call)) return false;
    AlipayJSBridge.call('openInBrowser', { url: url }, function () {});
    return true;
  }
  function openWechat() {
    if (!(window.WeixinJSBridge && WeixinJSBridge.invoke)) return false;
    WeixinJSBridge.invoke('openUrlByExtBrowser', { url: url }, function () {});
    return true;
  }
  if (alipay) {
    if (!openAlipay()) document.addEventListener('AlipayJSBridgeReady', openAlipay, false);
    return;
  }
  if (wechat) {
    if (!openWechat()) document.addEventListener('WeixinJSBridgeReady', openWechat, false);
    return;
  }
  if (isIOS) return;
  top.location.replace(url);
})();`;
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}
