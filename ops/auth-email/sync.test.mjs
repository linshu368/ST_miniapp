import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { emailCatalog, previewAuthEmail, renderAuthEmail, templatePatch } from './templates.mjs';
import {
  TEST_PROJECT_REF,
  buildPatch,
  literalResendKey,
  safeSummary,
  syncAuthEmail,
} from './sync.mjs';

const settings = {
  projectRef: TEST_PROJECT_REF,
  accessToken: 'synthetic-management-credential-not-valid',
  apiKey: ['re', 'test_only_never_valid'].join('_'),
  fromEmail: 'onboarding@resend.dev',
  senderName: '秘境账号服务',
  webOrigin: 'https://web.example.invalid',
};
const baseline = {
  site_url: 'https://previous.example.invalid/',
  uri_allow_list: 'https://admin.example.invalid/auth/callback,http://localhost:3003/',
  rate_limit_email_sent: 2,
  mailer_notifications_password_changed_enabled: false,
  external_email_enabled: true,
};
const json = (data) => new Response(JSON.stringify(data), { status: 200 });

test('all 13 messages explain their purpose, action and unexpected activity without remote assets', () => {
  assert.equal(emailCatalog.length, 13);
  assert.equal(emailCatalog.filter((item) => item.kind === 'authentication').length, 6);
  for (const item of emailCatalog) {
    assert.ok(item.subject.startsWith('【秘境】'));
    assert.ok(!item.subject.includes('.Token'));
    assert.ok(item.purpose.length > 12);
    assert.ok(item.steps.length >= 2);
    assert.match(item.notice, /如果/);
    const preview = previewAuthEmail(item.id, settings.webOrigin);
    assert.match(preview, /viewport/);
    assert.match(preview, /账号服务/);
    assert.ok(!/{{|__\w+__/.test(preview));
    assert.ok(!/<script|<img|<iframe|<form|javascript:/i.test(preview));
  }
  const patch = templatePatch(settings.webOrigin);
  assert.equal(Object.keys(patch).length, 26);
  assert.ok(Object.keys(patch).every((key) => !key.endsWith('_enabled')));
});

test('product recovery keeps OTP and a safe page link; other consumers keep confirmation links', () => {
  const template = renderAuthEmail('recovery', settings.webOrigin);
  assert.match(template, /{{ \.Token }}/);
  assert.match(template, /{{ \.ConfirmationURL }}/);
  assert.match(template, /{{ if eq \.RedirectTo/);
  assert.ok(template.includes('https://web.example.invalid/auth/forgot'));
  const product = previewAuthEmail('recovery', settings.webOrigin);
  assert.match(product, /123456/);
  assert.ok(!product.includes('href="https://web.example.invalid/auth/login"'));
  const other = previewAuthEmail('recovery', settings.webOrigin, 'link');
  assert.ok(other.includes('href="https://web.example.invalid/auth/login"'));
});

test('sign-in codes for new (signup) and existing (magic link) accounts read the same and carry no link', () => {
  for (const id of ['confirmation', 'magic_link']) {
    const template = renderAuthEmail(id, settings.webOrigin);
    assert.match(template, /{{ \.Token }}/);
    assert.match(template, /{{ if eq \.RedirectTo/);
    const product = previewAuthEmail(id, settings.webOrigin);
    assert.match(product, /123456/);
    assert.match(product, /登录秘境/);
    assert.ok(!product.includes('href="https://web.example.invalid/auth/'));
    assert.ok(!/设置的密码|填写邮箱、密码/.test(product));
    // 不是产品 Web 根地址发起的（如运营后台）仍保留原来的确认链接。
    const other = previewAuthEmail(id, settings.webOrigin, 'link');
    assert.ok(other.includes('href="https://web.example.invalid/auth/login"'));
  }
  const subjects = templatePatch(settings.webOrigin);
  assert.equal(subjects.mailer_subjects_confirmation, subjects.mailer_subjects_magic_link);
});

test('SMTP patch preserves Admin redirects, enabled flags and higher existing rate limits', () => {
  const patch = buildPatch(baseline, settings);
  assert.equal(patch.smtp_host, 'smtp.resend.com');
  assert.equal(patch.smtp_port, '465');
  assert.equal(patch.smtp_admin_email, settings.fromEmail);
  assert.equal(patch.rate_limit_email_sent, 30);
  assert.ok(patch.uri_allow_list.includes('https://admin.example.invalid/auth/callback'));
  assert.ok(patch.uri_allow_list.includes('http://localhost:3003/'));
  assert.ok(patch.uri_allow_list.includes('https://web.example.invalid/'));
  assert.ok(!('mailer_notifications_password_changed_enabled' in patch));
  assert.ok(!('external_email_enabled' in patch));
  assert.equal(
    buildPatch({ ...baseline, rate_limit_email_sent: 70 }, settings).rate_limit_email_sent,
    70
  );
});

test('the configured sender can be replaced without changing application code', () => {
  const patch = buildPatch(baseline, { ...settings, fromEmail: 'noreply@example.invalid' });
  assert.equal(patch.smtp_admin_email, 'noreply@example.invalid');
});

test('unknown targets and unsafe configuration stop before any management request', async () => {
  let requests = 0;
  const fetcher = async () => {
    requests++;
    return json(baseline);
  };
  await assert.rejects(
    syncAuthEmail({ ...settings, projectRef: 'not-the-test-project' }, { apply: true, fetcher }),
    { code: 'ONLY_CONFIRMED_TEST_PROJECT_ALLOWED' }
  );
  await assert.rejects(syncAuthEmail({ ...settings, accessToken: '' }, { fetcher }), {
    code: 'SUPABASE_MANAGEMENT_ACCESS_REQUIRED',
  });
  assert.equal(requests, 0);
  for (const origin of [
    'http://localhost:3000',
    'https://web.example.invalid/',
    'https://user:pass@example.invalid',
    'https://*.example.invalid',
  ])
    assert.throws(() => buildPatch(baseline, { ...settings, webOrigin: origin }), {
      code: 'INVALID_WEB_ORIGIN',
    });
  assert.throws(
    () =>
      buildPatch(baseline, {
        ...settings,
        fromEmail: 'a@example.invalid\r\nBcc: other@example.invalid',
      }),
    { code: 'INVALID_RESEND_FROM_EMAIL' }
  );
  assert.throws(() => buildPatch(baseline, { ...settings, senderName: 'name\nheader' }), {
    code: 'INVALID_RESEND_SENDER_NAME',
  });
});

test('credential input is parsed as one literal, never imported or evaluated', () => {
  const source = `import { Resend } from 'resend'; const client = new Resend('${settings.apiKey}'); throw new Error('must not execute');`;
  assert.equal(literalResendKey(source), settings.apiKey);
  assert.throws(() => literalResendKey('new Resend(process.env.KEY)'), {
    code: 'RESEND_LITERAL_KEY_REQUIRED',
  });
  assert.throws(() => literalResendKey(`${source}\n${source}`), {
    code: 'RESEND_LITERAL_KEY_REQUIRED',
  });
});

test('project keys cannot be mistaken for Supabase management access', async () => {
  const jwt = [
    Buffer.from(JSON.stringify({ typ: 'JWT' })).toString('base64url'),
    Buffer.from(JSON.stringify({ role: 'service_role' })).toString('base64url'),
    'not-a-real-signature',
  ].join('.');
  for (const token of [jwt, 'sb_secret_test_only', 'sb_publishable_test_only', settings.apiKey]) {
    let requests = 0;
    await assert.rejects(
      syncAuthEmail(
        { ...settings, accessToken: token },
        {
          fetcher: async () => {
            requests++;
            return json(baseline);
          },
        }
      ),
      { code: 'USE_ACCOUNT_ACCESS_TOKEN_NOT_PROJECT_API_KEY' }
    );
    assert.equal(requests, 0);
  }
});

test('plan is read-only and its output never includes credentials or full config', async () => {
  const calls = [];
  const summary = await syncAuthEmail(settings, {
    fetcher: async (_url, init) => {
      calls.push(init.method);
      return json({ ...baseline, smtp_pass: 'old-synthetic-secret' });
    },
  });
  assert.deepEqual(calls, ['GET']);
  assert.equal(summary.phase, 'plan');
  const text = JSON.stringify(summary);
  for (const value of [
    settings.apiKey,
    settings.accessToken,
    'old-synthetic-secret',
    baseline.uri_allow_list,
  ])
    assert.ok(!text.includes(value));
  assert.equal(summary.test_sender, true);
  assert.equal(safeSummary(buildPatch(baseline, settings), baseline).template_count, 13);
});

test('apply writes once, saves only nonsecret prior fields, verifies readback and preserves unrelated config', async () => {
  let live = { ...baseline, smtp_pass: 'old-synthetic-secret' };
  let backup;
  const calls = [];
  const summary = await syncAuthEmail(settings, {
    apply: true,
    beforeWrite: async (value) => {
      backup = value;
    },
    fetcher: async (_url, init) => {
      calls.push(init.method);
      if (init.method === 'PATCH') live = { ...live, ...JSON.parse(init.body) };
      return json(live);
    },
  });
  assert.deepEqual(calls, ['GET', 'GET', 'PATCH', 'GET']);
  assert.ok(!JSON.stringify(backup).includes('old-synthetic-secret'));
  assert.ok(!JSON.stringify(backup).includes(settings.apiKey));
  assert.equal(live.mailer_notifications_password_changed_enabled, false);
  assert.equal(live.external_email_enabled, true);
  assert.equal(summary.phase, 'applied');
  assert.equal(summary.nonsecret_fields_verified, true);
  assert.equal(summary.smtp_password_readback, 'not_checked');
});

test('observed drift aborts without backup or PATCH', async () => {
  let requests = 0;
  let backups = 0;
  await assert.rejects(
    syncAuthEmail(settings, {
      apply: true,
      beforeWrite: async () => {
        backups++;
      },
      fetcher: async (_url, init) => {
        assert.equal(init.method, 'GET');
        requests++;
        return json(
          requests === 1 ? baseline : { ...baseline, site_url: 'https://changed.example.invalid/' }
        );
      },
    }),
    { code: 'AUTH_CONFIG_CHANGED_REPLAN_REQUIRED' }
  );
  assert.equal(backups, 0);
});

test('an uncertain write is never retried and provider error bodies cannot escape', async () => {
  const methods = [];
  await assert.rejects(
    syncAuthEmail(settings, {
      apply: true,
      fetcher: async (_url, init) => {
        methods.push(init.method);
        if (init.method === 'PATCH') throw new Error(settings.apiKey);
        return json(baseline);
      },
    }),
    { code: 'WRITE_OUTCOME_UNKNOWN', message: 'WRITE_OUTCOME_UNKNOWN' }
  );
  assert.deepEqual(methods, ['GET', 'GET', 'PATCH', 'GET']);
  await assert.rejects(
    syncAuthEmail(settings, {
      fetcher: async () => new Response(settings.accessToken, { status: 403 }),
    }),
    { code: 'AUTH_CONFIG_READ_REJECTED', status: 403, message: 'AUTH_CONFIG_READ_REJECTED' }
  );
});

test('a successful PATCH with inconsistent readback is not reported as applied', async () => {
  await assert.rejects(
    syncAuthEmail(settings, {
      apply: true,
      fetcher: async () => json(baseline),
    }),
    { code: 'AUTH_CONFIG_POSTCHECK_FAILED' }
  );
});

test('offline mail layouts fit narrow, mobile and desktop widths without network access', async () => {
  const uiRequire = createRequire(new URL('../../packages/ui-tests/package.json', import.meta.url));
  const { chromium } = uiRequire('@playwright/test');
  const browser = await chromium.launch({ headless: true });
  const directory = fileURLToPath(new URL('../../output/auth-email/screenshots/', import.meta.url));
  await mkdir(directory, { recursive: true });
  try {
    for (const width of [320, 390, 960]) {
      const context = await browser.newContext({ viewport: { width, height: 900 } });
      await context.route('**/*', (route) => route.abort());
      const page = await context.newPage();
      for (const item of emailCatalog) {
        await page.setContent(previewAuthEmail(item.id, settings.webOrigin));
        assert.equal(await page.getByRole('heading', { name: item.title, exact: true }).count(), 1);
        assert.ok(
          await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)
        );
        if (
          (item.id === 'confirmation' && width === 320) ||
          (item.id === 'recovery' && width === 390) ||
          (item.id === 'password_changed_notification' && width === 960)
        )
          await page.screenshot({ path: `${directory}${item.id}-${width}.png`, fullPage: true });
      }
      for (const id of ['confirmation', 'magic_link', 'recovery']) {
        await page.setContent(previewAuthEmail(id, settings.webOrigin, 'link'));
        assert.ok(
          await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)
        );
      }
      await context.close();
    }
  } finally {
    await browser.close();
  }
});
