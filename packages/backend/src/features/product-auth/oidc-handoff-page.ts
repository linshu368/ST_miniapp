/**
 * Android App Telegram OIDC 浏览器交接完成/失败提示页。
 *
 * 仅使用自定义协议 mijing://auth-return 尝试唤回（不带 intent:// package fallback，
 * 避免存量老 APK 未注册 auth-return 时被 Chrome 跳到不存在的 Google Play 页）；
 * 老 APK 停留在当前页提示用户关闭浏览器或切回秘境 APP，回到前台后自动完成换票登录。
 */
export const ANDROID_AUTH_RETURN_DEEP_LINK = 'mijing://auth-return?status=ok';
export const ANDROID_AUTH_RETURN_ERROR_DEEP_LINK = 'mijing://auth-return?status=error';

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function renderAndroidTelegramAuthPage(input: {
  ok: boolean;
  title?: string;
  body?: string;
}): string {
  const deepLink = input.ok ? ANDROID_AUTH_RETURN_DEEP_LINK : ANDROID_AUTH_RETURN_ERROR_DEEP_LINK;
  const badge = input.ok ? '✓ 授权成功' : '登录未完成';
  const title = input.title ?? (input.ok ? 'Telegram 授权成功' : 'Telegram 登录未完成');
  const body =
    input.body ??
    (input.ok
      ? '请点击下方按钮返回秘境 APP；若页面未自动跳转，点左上角关闭或直接从后台切回秘境 APP，登录将自动完成。'
      : '本次授权已取消、超时或已失效。请关闭当前页面并切回秘境 APP 重新发起 Telegram 登录。');
  const sub = input.ok
    ? '回到秘境 APP 后即可关闭 VPN，正常聊天与充值。'
    : '提示：如果一直失败，请确认 VPN 已连接后再切回 APP 重试，或改用邮箱验证码登录。';

  // 仅在授权成功时自动尝试一次自定义协议唤回；老包不支持时会静默停在当前提示页。
  const script = input.ok
    ? `setTimeout(function(){try{window.location.href=${JSON.stringify(deepLink)};}catch(_){}},220);`
    : '';

  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="color-scheme" content="dark">
<title>${escapeHtml(title)} - 秘境</title>
<style>
  *{box-sizing:border-box}
  body{margin:0;min-height:100dvh;display:grid;place-items:center;padding:24px;background:#1d181c;color:#f5eff3;font:15px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"PingFang SC","Microsoft YaHei",sans-serif}
  main{width:100%;max-width:360px;background:#251f24;border:1px solid rgba(255,255,255,.08);border-radius:24px;padding:28px 22px;text-align:center;box-shadow:0 20px 50px rgba(0,0,0,.45)}
  .badge{display:inline-block;padding:4px 12px;border-radius:999px;font-size:12px;font-weight:700;margin-bottom:12px;background:${input.ok ? 'rgba(52,211,153,.16)' : 'rgba(248,113,113,.16)'};color:${input.ok ? '#6ee7b7' : '#fca5a5'}}
  h1{margin:0 0 10px;font-size:20px;line-height:1.3;font-weight:700}
  p{margin:0 0 18px;color:#c9bfc6;font-size:14px}
  .btn{display:block;width:100%;padding:13px 18px;border-radius:999px;border:0;background:#e55a8f;color:#fff;font-size:15px;font-weight:700;text-decoration:none;cursor:pointer}
  .sub{margin:14px 0 0;font-size:12px;color:#9c9099}
</style>
</head>
<body>
<main>
  <div class="badge">${escapeHtml(badge)}</div>
  <h1>${escapeHtml(title)}</h1>
  <p>${escapeHtml(body)}</p>
  <a class="btn" href="${escapeHtml(deepLink)}">返回秘境 APP</a>
  <p class="sub">${escapeHtml(sub)}</p>
</main>
${script ? `<script>${script}</script>` : ''}
</body>
</html>`;
}
