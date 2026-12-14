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
}): string {
  return renderReturnPage({
    title: '返回 Telegram',
    body: '支付已经提交。正在打开 Telegram。',
    primaryLabel: '返回 Telegram',
    primaryHref: input.externalUrl,
    script: walletHandoffScript(input.wallet),
  });
}

export function renderTelegramLaunchPage(targets: { webUrl: string }): string {
  return renderReturnPage({
    title: '返回 Telegram',
    body: '支付已经提交。正在返回 Telegram，在订单页查看结果。',
    primaryLabel: '返回 Telegram',
    primaryHref: targets.webUrl,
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

/** 支付宝/微信内置浏览器没有用户在外部浏览器的登录 Cookie，展示结果态并引导切回或用系统浏览器打开。 */
export function renderWebWalletReturnPage(input: {
  targetUrl: string;
  wallet: 'alipay' | 'wechat';
  paid: boolean;
}): string {
  return renderReturnPage({
    title: input.paid ? '支付成功' : '支付已提交',
    body: input.paid
      ? '星尘/会员已确认到账，请切回原浏览器查看，或点击下方按钮在系统浏览器打开订单页。'
      : '支付结果正在确认中，请切回原浏览器查看，或点击下方按钮在系统浏览器打开订单页。',
    primaryLabel: '在系统浏览器打开订单页',
    primaryHref: input.targetUrl,
    script: walletHandoffScript(input.wallet),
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
  title: string;
  body: string;
  primaryLabel: string;
  primaryHref: string;
  script: string;
}): string {
  const link = input.primaryHref
    ? `<a id="open" href="${escapeHtml(input.primaryHref)}">${escapeHtml(input.primaryLabel)}</a>`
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
  a{display:block;margin-top:1rem;padding:.9rem 1rem;border-radius:.75rem;background:#2ea6ff;color:#fff;font-weight:600;text-align:center;text-decoration:none}
</style>
</head>
<body>
<main>
  <h1>${escapeHtml(input.title)}</h1>
  <p>${escapeHtml(input.body)}</p>
  ${link}
</main>
<script>
${input.script}
</script>
</body>
</html>`;
}

function walletHandoffScript(wallet: 'alipay' | 'wechat'): string {
  const open =
    wallet === 'alipay'
      ? `if (!(window.AlipayJSBridge && AlipayJSBridge.call)) return false;
    AlipayJSBridge.call('openInBrowser', { url: url });
    return true;`
      : `if (!(window.WeixinJSBridge && WeixinJSBridge.invoke)) return false;
    WeixinJSBridge.invoke('openUrlByExtBrowser', { url: url }, function () {});
    return true;`;
  const ready = wallet === 'alipay' ? 'AlipayJSBridgeReady' : 'WeixinJSBridgeReady';
  return `(function () {
  var open = document.getElementById('open');
  if (!open) return;
  var url = open.href;
  function openOutside() {
    ${open}
  }
  // iOS/新版钱包可能拦截非手势调用，点击按钮时须在用户手势内再次触发 JSBridge。
  open.addEventListener('click', function (event) {
    if (openOutside()) event.preventDefault();
  });
  if (!openOutside()) document.addEventListener('${ready}', openOutside, false);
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
  return `(function () {
  var open = document.getElementById('open');
  if (!open) return;
  var url = open.href;
  var ua = navigator.userAgent;
  var alipay = /AlipayClient|AliApp\\(AP/i.test(ua);
  var wechat = /MicroMessenger/i.test(ua);
  function openAlipay() {
    if (!(window.AlipayJSBridge && AlipayJSBridge.call)) return false;
    AlipayJSBridge.call('openInBrowser', { url: url });
    return true;
  }
  function openWechat() {
    if (!(window.WeixinJSBridge && WeixinJSBridge.invoke)) return false;
    WeixinJSBridge.invoke('openUrlByExtBrowser', { url: url }, function () {});
    return true;
  }
  if (alipay) {
    open.addEventListener('click', function (event) { if (openAlipay()) event.preventDefault(); });
    if (!openAlipay()) document.addEventListener('AlipayJSBridgeReady', openAlipay, false);
    return;
  }
  if (wechat) {
    open.addEventListener('click', function (event) { if (openWechat()) event.preventDefault(); });
    if (!openWechat()) document.addEventListener('WeixinJSBridgeReady', openWechat, false);
    return;
  }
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
