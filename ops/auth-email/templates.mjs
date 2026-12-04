import { readFile } from 'node:fs/promises';

const catalog = JSON.parse(await readFile(new URL('./catalog.json', import.meta.url), 'utf8'));
const layout = await readFile(new URL('./layout.html', import.meta.url), 'utf8');

export const emailCatalog = Object.freeze(catalog);

function escapeHtml(value) {
  return value.replace(
    /[&<>"']/g,
    (char) =>
      ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;',
      })[char]
  );
}

export function webRoot(origin) {
  let url;
  try {
    url = new URL(origin);
  } catch {
    throw new Error('INVALID_WEB_ORIGIN');
  }
  if (
    url.protocol !== 'https:' ||
    url.origin !== origin ||
    url.username ||
    url.password ||
    url.hostname.includes('*')
  )
    throw new Error('INVALID_WEB_ORIGIN');
  return `${url.origin}/`;
}

function instructions(steps) {
  return `<ol style="padding-left: 22px; margin: 20px 0; font-size: 14px; line-height: 1.9;">${steps.map((step) => `<li>${escapeHtml(step)}</li>`).join('')}</ol>`;
}

function button(label, href) {
  return `<p style="margin: 24px 0;"><a href="${href}" style="display: inline-block; background-color: #6742a6; color: #ffffff; text-decoration: none; border-radius: 8px; padding: 13px 20px; font-size: 14px; line-height: 1.5;">${escapeHtml(label)}</a></p>`;
}

function codeBlock() {
  return '<div style="margin: 20px 0; padding: 20px 8px; text-align: center; background-color: #f2ecfa; border-radius: 10px;"><p style="margin: 0 0 10px; color: #655d70; font-size: 12px;">本次操作验证码</p><p style="margin: 0; font-size: 28px; line-height: 1.4; letter-spacing: 4px; font-weight: 700; color: #503080;">{{ .Token }}</p></div><p style="font-size: 12px; line-height: 1.8; color: #797184;">验证码仅用于本次操作，请勿转发。如已过期，请回到操作页面重新获取。</p>';
}

export function renderAuthEmail(id, origin) {
  const item = catalog.find((entry) => entry.id === id);
  if (!item) throw new Error('UNKNOWN_AUTH_EMAIL_TEMPLATE');
  const root = webRoot(origin);
  let content = instructions(item.steps);
  if (item.code) content += codeBlock();
  if (item.productPath && item.kind === 'authentication') {
    // 登录验证码邮件不放按钮：在邮件里点开会是一个新页面，用户要回原来的登录框输码。
    const product =
      content + (item.action ? button(item.action, new URL(item.productPath, root).href) : '');
    // Link-based consumers (including Admin) keep the provider's trusted confirmation link.
    const fallback =
      instructions([
        '如果是你本人发起，请点击下方按钮继续操作。',
        '链接只能使用一次，请勿转发给他人。',
      ]) + button(item.fallbackAction, '{{ .ConfirmationURL }}');
    content = `{{ if eq .RedirectTo "${root}" }}${product}{{ else }}${fallback}{{ end }}`;
  } else if (item.action) {
    content += button(
      item.action,
      item.productPath ? new URL(item.productPath, root).href : '{{ .ConfirmationURL }}'
    );
  }
  const slots = {
    TITLE: escapeHtml(item.title),
    PURPOSE: escapeHtml(item.purpose),
    KIND: item.kind === 'notification' ? '账号安全通知' : '请确认是你本人发起的操作',
    CONTENT: content,
    NOTICE: escapeHtml(item.notice),
    WEB_ROOT: escapeHtml(root),
  };
  return layout.replace(/__([A-Z_]+)__/g, (_match, name) => slots[name]);
}

export function templatePatch(origin) {
  return Object.fromEntries(
    catalog.flatMap((item) => [
      [`mailer_subjects_${item.id}`, item.subject],
      [`mailer_templates_${item.id}_content`, renderAuthEmail(item.id, origin)],
    ])
  );
}

/** Offline sample only: never use this renderer for actual verification or delivery. */
export function previewAuthEmail(id, origin, audience = 'product') {
  const root = webRoot(origin);
  const values = { Token: '123456', ConfirmationURL: `${root}auth/login`, RedirectTo: root };
  return renderAuthEmail(id, origin)
    .replace(
      /{{ if eq \.RedirectTo "[^"]+" }}([\s\S]*?){{ else }}([\s\S]*?){{ end }}/g,
      (_match, product, fallback) => (audience === 'product' ? product : fallback)
    )
    .replace(/{{ \.(\w+) }}/g, (_match, name) => escapeHtml(values[name] || '演示内容'));
}
