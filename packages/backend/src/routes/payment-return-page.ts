/**
 * 支付回跳页。浏览器回跳只负责把人送回去，不作为入账依据。
 *
 * 支付宝、微信里直接打开 https://t.me 会落到网页版，网页版没有 Telegram 登录态。
 * 这两个内置浏览器先把系统浏览器打开到本页的 external=1；系统浏览器再打开 tg://，进入 Telegram。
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
}): { appUrl: string } {
  const start = paymentReturnStartParam(input.orderId);
  const query = new URLSearchParams({
    domain: input.botUsername,
    appname: input.shortName,
    startapp: start,
  });
  return { appUrl: `tg://resolve?${query.toString()}` };
}

/** 系统浏览器打开的回跳地址。不要把 t.me 交给支付宝或微信。 */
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

export function renderTelegramLaunchPage(targets: { appUrl: string }): string {
  return renderReturnPage({
    title: '返回 Telegram',
    body: '支付已经提交。正在打开 Telegram。',
    primaryLabel: '返回 Telegram',
    primaryHref: targets.appUrl,
    script: telegramLaunchScript(),
  });
}

export function renderWebReturnPage(target: string): string {
  return renderReturnPage({
    title: '返回订单',
    body: '支付已经提交。正在回到网页版订单页。',
    primaryLabel: '返回订单',
    primaryHref: target,
    script: `(function () {
  var open = document.getElementById('open');
  if (open) location.replace(open.href);
})();`,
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
  if (!openOutside()) document.addEventListener('${ready}', openOutside, false);
})();`;
}

function telegramLaunchScript(): string {
  return `(function () {
  var open = document.getElementById('open');
  if (open) location.replace(open.href);
})();`;
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}
