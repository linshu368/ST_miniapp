/**
 * 支付回跳页。浏览器回跳只负责把人送回去，不作为入账依据。
 *
 * 支付宝和微信的内置浏览器都会拦截 tg://。Telegram 回跳只用 https://t.me 深链：
 * 支付宝、微信里交给系统浏览器打开，其它浏览器直接跳到这条链接，由系统唤起 Telegram。
 * 网页版回到配置好的 WEB_ORIGIN 订单页。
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

export function renderTelegramReturnPage(targets: { webUrl: string }): string {
  return renderReturnPage({
    title: '返回 Telegram',
    body: '支付已经提交。正在返回 Telegram，在订单页查看结果。',
    primaryLabel: '返回 Telegram',
    primaryHref: targets.webUrl,
    autoOpen: 'telegram',
  });
}

export function androidReturnTargets(orderId: string | null): {
  deepLink: string;
  intentUrl: string;
} {
  const query = orderId ? `?order_id=${encodeURIComponent(orderId)}` : '';
  return {
    deepLink: `mijing://payment-return${query}`,
    intentUrl: `intent://payment-return${query}#Intent;scheme=mijing;package=com.mijing.app;end`,
  };
}

export function renderAndroidReturnPage(targets: { deepLink: string; intentUrl: string }): string {
  return renderReturnPage({
    title: '正在返回秘境',
    body: '支付已提交，正在返回秘境查看结果。若未自动返回，请点击下方按钮。',
    primaryLabel: '返回秘境',
    primaryHref: targets.deepLink,
    intentHref: targets.intentUrl,
    autoOpen: 'android',
  });
}

export function renderWebReturnPage(target: string): string {
  return renderReturnPage({
    title: '返回订单',
    body: '支付已经提交。正在回到网页版订单页。',
    primaryLabel: '返回订单',
    primaryHref: target,
    autoOpen: 'replace',
  });
}

function renderReturnPage(input: {
  title: string;
  body: string;
  primaryLabel: string;
  primaryHref: string;
  intentHref?: string;
  autoOpen: 'replace' | 'telegram' | 'android';
}): string {
  const isAndroid = input.autoOpen === 'android';
  const script =
    input.autoOpen === 'telegram'
      ? telegramOpenScript()
      : isAndroid
        ? androidOpenScript()
        : webOpenScript();
  const bg = isAndroid ? '#1d181c' : '#0f1115';
  const accent = isAndroid ? '#e55a8f' : '#2ea6ff';
  const intentAttr = input.intentHref ? ` data-intent="${escapeHtml(input.intentHref)}"` : '';
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="referrer" content="no-referrer">
<title>${escapeHtml(input.title)}</title>
<style>
  body{margin:0;font:16px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;background:${bg};color:#f5f5f5}
  main{max-width:28rem;margin:0 auto;padding:3rem 1.25rem}
  a{display:block;margin-top:1rem;padding:.9rem 1rem;border-radius:.75rem;background:${accent};color:#fff;font-weight:600;text-align:center;text-decoration:none}
</style>
</head>
<body>
<main>
  <h1>${escapeHtml(input.title)}</h1>
  <p>${escapeHtml(input.body)}</p>
  <a id="open" href="${escapeHtml(input.primaryHref)}"${intentAttr}>${escapeHtml(input.primaryLabel)}</a>
</main>
<script>
${script}
</script>
</body>
</html>`;
}

function androidOpenScript(): string {
  // 链接仅从页面 DOM 属性读取，不把订单号拼进脚本；优先直唤 mijing://，支付宝内置页未跳走时自动关闭回退原应用。
  return `(function () {
  var open = document.getElementById('open');
  if (!open) return;
  var url = open.getAttribute('href');
  var intentUrl = open.getAttribute('data-intent');
  var ua = navigator.userAgent;
  var alipay = /AlipayClient|AliApp\\(AP/i.test(ua);
  if (url) location.replace(url);
  setTimeout(function () {
    if (document.hidden) return;
    if (alipay && window.AlipayJSBridge && AlipayJSBridge.call) {
      AlipayJSBridge.call('exitApp');
      return;
    }
    if (intentUrl && /Android/i.test(ua)) location.replace(intentUrl);
  }, 900);
})();`;
}

function webOpenScript(): string {
  return `var open = document.getElementById('open');
  if (open) location.replace(open.href);`;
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
    if (!openAlipay()) document.addEventListener('AlipayJSBridgeReady', openAlipay, false);
    return;
  }
  if (wechat) {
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
