import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { emailCatalog, previewAuthEmail, templatePatch, webRoot } from './templates.mjs';

export const TEST_PROJECT_REF = 'zoqelpfhurwehlvypryl';
const root = fileURLToPath(new URL('../../', import.meta.url));
const defaultOrigin = 'https://st-miniapp-web.vercel.app';

export class AuthEmailConfigError extends Error {
  constructor(code, status) {
    super(code);
    this.code = code;
    this.status = status;
  }
}

export function literalResendKey(source) {
  // Never import/evaluate the user's example: it may immediately send a real email.
  const matches = [...source.matchAll(/new\s+Resend\s*\(\s*(['"])(re_[A-Za-z0-9_-]+)\1\s*\)/g)];
  if (matches.length !== 1) throw new AuthEmailConfigError('RESEND_LITERAL_KEY_REQUIRED');
  return matches[0][2];
}

function assertTarget(projectRef) {
  if (projectRef !== TEST_PROJECT_REF)
    throw new AuthEmailConfigError('ONLY_CONFIRMED_TEST_PROJECT_ALLOWED');
}

function assertManagementAccess(value) {
  if (!value) throw new AuthEmailConfigError('SUPABASE_MANAGEMENT_ACCESS_REQUIRED');
  let projectKey = /^(sb_secret_|sb_publishable_|re_)/.test(value);
  if (value.startsWith('eyJ')) {
    try {
      const claims = JSON.parse(Buffer.from(value.split('.')[1], 'base64url').toString('utf8'));
      projectKey = ['anon', 'service_role'].includes(claims.role);
    } catch {
      /* The management API will reject malformed or unknown credentials. */
    }
  }
  if (projectKey) throw new AuthEmailConfigError('USE_ACCOUNT_ACCESS_TOKEN_NOT_PROJECT_API_KEY');
}

export function buildPatch(current, settings) {
  assertTarget(settings.projectRef);
  const from = settings.fromEmail;
  if (!from || from.length > 254 || !/^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(from))
    throw new AuthEmailConfigError('INVALID_RESEND_FROM_EMAIL');
  if (!settings.senderName || settings.senderName.length > 80 || /[\r\n]/.test(settings.senderName))
    throw new AuthEmailConfigError('INVALID_RESEND_SENDER_NAME');
  if (!/^re_[A-Za-z0-9_-]+$/.test(settings.apiKey || ''))
    throw new AuthEmailConfigError('RESEND_KEY_REQUIRED');
  if (typeof current.uri_allow_list !== 'string' || typeof current.site_url !== 'string')
    throw new AuthEmailConfigError('UNEXPECTED_AUTH_CONFIG_SHAPE');
  const rate = Number(current.rate_limit_email_sent ?? 2);
  if (!Number.isInteger(rate) || rate < 0 || rate > 100000)
    throw new AuthEmailConfigError('UNEXPECTED_EMAIL_RATE_LIMIT');
  let targetRoot;
  try {
    targetRoot = webRoot(settings.webOrigin);
  } catch {
    throw new AuthEmailConfigError('INVALID_WEB_ORIGIN');
  }
  const redirects = current.uri_allow_list
    .split(',')
    .map((url) => url.trim())
    .filter(Boolean);
  if (!redirects.includes(targetRoot)) redirects.push(targetRoot);
  return {
    smtp_host: 'smtp.resend.com',
    smtp_port: '465',
    smtp_user: 'resend',
    smtp_pass: settings.apiKey,
    smtp_admin_email: from,
    smtp_sender_name: settings.senderName,
    site_url: targetRoot,
    uri_allow_list: redirects.join(','),
    rate_limit_email_sent: Math.max(rate, 30),
    ...templatePatch(settings.webOrigin),
  };
}

function nonsecretFields(config, names) {
  return Object.fromEntries(
    names.filter((name) => name !== 'smtp_pass').map((name) => [name, config[name] ?? null])
  );
}

function digest(value) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

export function safeSummary(patch, current) {
  return {
    target: TEST_PROJECT_REF,
    template_count: emailCatalog.length,
    test_sender: patch.smtp_admin_email.toLowerCase().endsWith('@resend.dev'),
    changed_field_names: Object.keys(patch).filter(
      (name) =>
        name === 'smtp_pass' || JSON.stringify(patch[name]) !== JSON.stringify(current[name])
    ),
    credential_values: 'withheld',
  };
}

async function authConfig(method, settings, patch, fetcher) {
  assertTarget(settings.projectRef);
  let response;
  try {
    response = await fetcher(
      `https://api.supabase.com/v1/projects/${TEST_PROJECT_REF}/config/auth`,
      {
        method,
        headers: {
          Authorization: `Bearer ${settings.accessToken}`,
          'Content-Type': 'application/json',
        },
        ...(patch ? { body: JSON.stringify(patch) } : {}),
        signal: AbortSignal.timeout(10000),
        redirect: 'error',
      }
    );
  } catch {
    throw new AuthEmailConfigError(
      method === 'PATCH' ? 'WRITE_OUTCOME_UNKNOWN' : 'AUTH_CONFIG_READ_FAILED'
    );
  }
  if (!response.ok)
    throw new AuthEmailConfigError(
      method === 'PATCH' ? 'AUTH_CONFIG_UPDATE_REJECTED' : 'AUTH_CONFIG_READ_REJECTED',
      response.status
    );
  // PATCH may return credentials. Never log or persist its response body.
  if (method === 'PATCH') return null;
  try {
    return await response.json();
  } catch {
    throw new AuthEmailConfigError('UNEXPECTED_AUTH_CONFIG_RESPONSE');
  }
}

export async function syncAuthEmail(
  settings,
  { apply = false, fetcher = fetch, beforeWrite = async () => {} } = {}
) {
  assertTarget(settings.projectRef);
  assertManagementAccess(settings.accessToken);
  const current = await authConfig('GET', settings, null, fetcher);
  const patch = buildPatch(current, settings);
  const summary = safeSummary(patch, current);
  if (!apply) return { phase: 'plan', ...summary };
  const names = Object.keys(patch);
  const baseline = nonsecretFields(current, names);
  // The API has no conditional config update: reject observed drift rather than overwriting it.
  const latest = await authConfig('GET', settings, null, fetcher);
  if (digest(nonsecretFields(latest, names)) !== digest(baseline))
    throw new AuthEmailConfigError('AUTH_CONFIG_CHANGED_REPLAN_REQUIRED');
  await beforeWrite({
    target: TEST_PROJECT_REF,
    captured_at: new Date().toISOString(),
    fields: baseline,
    smtp_password_restore_requires_original_secret: true,
  });
  try {
    await authConfig('PATCH', settings, patch, fetcher);
  } catch (error) {
    // Never repeat an uncertain write. One best-effort read is diagnostic only.
    if (error instanceof AuthEmailConfigError && error.code === 'WRITE_OUTCOME_UNKNOWN') {
      try {
        await authConfig('GET', settings, null, fetcher);
      } catch {
        /* Keep the original outcome. */
      }
    }
    throw error;
  }
  const after = await authConfig('GET', settings, null, fetcher);
  const mismatched = names.filter(
    (name) => name !== 'smtp_pass' && JSON.stringify(after[name]) !== JSON.stringify(patch[name])
  );
  if (mismatched.length) throw new AuthEmailConfigError('AUTH_CONFIG_POSTCHECK_FAILED');
  return {
    phase: 'applied',
    ...summary,
    nonsecret_fields_verified: true,
    smtp_password_readback: 'not_checked',
  };
}

async function writeBackup(value) {
  const dir = resolve(root, 'ops/exports/auth-email');
  await mkdir(dir, { recursive: true });
  await writeFile(
    resolve(dir, `${TEST_PROJECT_REF}-${randomUUID()}.json`),
    JSON.stringify(value, null, 2),
    { flag: 'wx', mode: 0o600 }
  );
}

export async function writePreviews(origin, directory = resolve(root, 'output/auth-email')) {
  webRoot(origin);
  await mkdir(directory, { recursive: true });
  for (const item of emailCatalog) {
    await writeFile(resolve(directory, `${item.id}.html`), previewAuthEmail(item.id, origin));
    if (item.productPath && item.kind === 'authentication')
      await writeFile(
        resolve(directory, `${item.id}-link-consumer.html`),
        previewAuthEmail(item.id, origin, 'link')
      );
  }
  const list = emailCatalog
    .map((item) => `<li><a href="./${item.id}.html">${item.subject}</a><p>${item.purpose}</p></li>`)
    .join('');
  await writeFile(
    resolve(directory, 'index.html'),
    `<!doctype html><html lang="zh-CN"><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>秘境账号邮件预览</title><body style="max-width:760px;margin:32px auto;padding:0 20px;font-family:sans-serif;line-height:1.8"><h1>秘境账号邮件预览</h1><p>以下全部为离线演示，不会发送邮件或执行账号操作。验证码仅为虚构示例。</p><ol>${list}</ol><p><a href="./confirmation-link-consumer.html">其他确认链接调用方示例</a> · <a href="./recovery-link-consumer.html">其他恢复链接调用方示例</a></p></body></html>`
  );
  return {
    phase: 'preview',
    template_count: emailCatalog.length,
    index: resolve(directory, 'index.html'),
  };
}

async function main() {
  const args = process.argv.slice(2);
  if (args.length > 1 || (args.length && !['--preview', '--plan', '--apply'].includes(args[0])))
    throw new AuthEmailConfigError('USE_PREVIEW_PLAN_OR_APPLY_ONLY');
  const privateEnv = resolve(root, 'scripts/.env.resend.local');
  if (existsSync(privateEnv)) process.loadEnvFile(privateEnv);
  const webOrigin = process.env.WEB_ORIGIN || defaultOrigin;
  if (args[0] === '--preview') return writePreviews(webOrigin);
  const projectRef = process.env.SUPABASE_PROJECT_REF || TEST_PROJECT_REF;
  assertTarget(projectRef);
  const accessToken = process.env.SUPABASE_ACCESS_TOKEN || '';
  if (!accessToken) throw new AuthEmailConfigError('SUPABASE_MANAGEMENT_ACCESS_REQUIRED');
  const apiKey =
    process.env.RESEND_API_KEY || literalResendKey(await readFile(resolve(root, '1.ts'), 'utf8'));
  const settings = {
    projectRef,
    accessToken,
    apiKey,
    webOrigin,
    fromEmail: process.env.RESEND_FROM_EMAIL || 'onboarding@resend.dev',
    senderName: process.env.RESEND_SENDER_NAME || '秘境账号服务',
  };
  return syncAuthEmail(settings, { apply: args[0] === '--apply', beforeWrite: writeBackup });
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  // Refuse an inherited TLS bypass for credentials sent to provider management APIs.
  process.env.NODE_TLS_REJECT_UNAUTHORIZED = '1';
  main()
    .then((summary) => process.stdout.write(`${JSON.stringify(summary)}\n`))
    .catch((error) => {
      process.stderr.write(
        `${JSON.stringify({
          phase: 'stopped',
          code: error instanceof AuthEmailConfigError ? error.code : 'AUTH_EMAIL_CONFIG_FAILED',
          ...(error instanceof AuthEmailConfigError && error.status
            ? { http_status: error.status }
            : {}),
        })}\n`
      );
      process.exitCode = 1;
    });
}
