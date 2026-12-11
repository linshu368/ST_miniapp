/**
 * 支付回跳页。浏览器回跳只负责把人送回去，不作为入账依据。
 *
 * 外部浏览器直接打开 https://t.me/... 时，t.me 网页经常把地址换成首页并停住。
 * Telegram 侧改为 tg://resolve，由系统打开已安装的 Telegram。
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
}): { appUrl: string; webUrl: string } {
  const start = paymentReturnStartParam(input.orderId);
  const appUrl = new URL('tg://resolve');
  appUrl.searchParams.set('domain', input.botUsername);
  appUrl.searchParams.set('appname', input.shortName);
  appUrl.searchParams.set('startapp', start);
  const webUrl = new URL(`https://t.me/${input.botUsername}/${input.shortName}`);
  webUrl.searchParams.set('startapp', start);
  return { appUrl: appUrl.toString(), webUrl: webUrl.toString() };
}

export function renderTelegramReturnPage(targets: { appUrl: string; webUrl: string }): string {
  return renderReturnPage({
    title: '返回 Telegram',
    body: '支付已经提交。点下面的按钮回到 Telegram，在订单页查看结果。',
    primaryLabel: '返回 Telegram',
    primaryHref: targets.appUrl,
    secondaryLabel: '没有打开时，用浏览器再试一次',
    secondaryHref: targets.webUrl,
    autoOpen: 'assign',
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
  secondaryLabel?: string;
  secondaryHref?: string;
  autoOpen: 'assign' | 'replace';
}): string {
  const secondary =
    input.secondaryHref && input.secondaryLabel
      ? `<a class="secondary" href="${escapeHtml(input.secondaryHref)}">${escapeHtml(input.secondaryLabel)}</a>`
      : '';
  const navigate =
    input.autoOpen === 'replace' ? 'location.replace(open.href)' : 'location.href = open.href';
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
  a{display:block;margin-top:1rem;padding:.9rem 1rem;border-radius:.75rem;text-align:center;text-decoration:none}
  .primary{background:#2ea6ff;color:#fff;font-weight:600}
  .secondary{color:#9ad7ff}
</style>
</head>
<body>
<main>
  <h1>${escapeHtml(input.title)}</h1>
  <p>${escapeHtml(input.body)}</p>
  <a id="open" class="primary" href="${escapeHtml(input.primaryHref)}">${escapeHtml(input.primaryLabel)}</a>
  ${secondary}
</main>
<script>
  var open = document.getElementById('open');
  if (open) ${navigate};
</script>
</body>
</html>`;
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}
