import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  EmailCredentialsSchema,
  EmailCodeRequestSchema,
  EmailPasswordSetSchema,
  EmailSigninSchema,
  TelegramHandoffExchangeSchema,
  TelegramLoginStartSchema,
  parseClientSurface,
  type AndroidClientUpdateResponse,
  type ProductSession,
  type TelegramHandoffExchangeData,
  type TelegramLoginStartData,
} from '@miniapp/shared';

/**
 * Web 游客先聊：Cookie preview_guest=1 表示本机选过「先以游客身份聊聊」。
 * turns 由对话接口在游客发消息时加一，满 5 轮返回 guest_turn_limit；切场景时清零。
 */
export const previewGuest = {
  turns: 0,
  limit: 5,
  reset() {
    this.turns = 0;
  },
};

export const previewTelegramHandoff = {
  handoffId: null as string | null,
  returnTo: '/characters',
  approved: false,
  reset() {
    this.handoffId = null;
    this.returnTo = '/characters';
    this.approved = false;
  },
};
const PREVIEW_HANDOFF_ID = 'H'.repeat(43);
const CLEAR_OIDC = 'preview_oidc_binding=; Path=/; Max-Age=0; SameSite=Lax';
const GUEST_USER_ID = '70000000-0000-4000-8000-000000000009';
const CLEAR_GUEST = 'preview_guest=; Path=/; Max-Age=0; SameSite=Lax';

export function isPreviewGuest(req: IncomingMessage): boolean {
  const cookie = req.headers.cookie ?? '';
  return cookie.includes('preview_guest=1') && !cookie.includes('preview_account=');
}

function guestSession(): ProductSession {
  const used = Math.min(previewGuest.turns, previewGuest.limit);
  return {
    userId: GUEST_USER_ID,
    method: 'guest',
    displayName: '游客',
    expiresAt: null,
    guestChat: { used, limit: previewGuest.limit, exhausted: used >= previewGuest.limit },
  };
}

function readPreviewTgSession(req: IncomingMessage): string | null {
  const match = /(?:^|;\s*)preview_tg_session=([1-9]\d{0,15})(?:;|$)/.exec(
    req.headers.cookie ?? ''
  );
  return match ? match[1]! : null;
}

function parseFixtureTelegramUser(
  raw: string | string[] | undefined
): { id: number; firstName: string } | null {
  if (typeof raw !== 'string' || !raw) return null;
  try {
    const userStr = new URLSearchParams(raw).get('user');
    if (!userStr) return null;
    const parsed = JSON.parse(userStr) as { id?: unknown; first_name?: unknown };
    if (typeof parsed.id !== 'number' || !Number.isSafeInteger(parsed.id) || parsed.id <= 0)
      return null;
    return {
      id: parsed.id,
      firstName:
        typeof parsed.first_name === 'string' && parsed.first_name.trim()
          ? parsed.first_name.trim()
          : '预览用户',
    };
  } catch {
    return null;
  }
}

/** Synthetic local-only identities. No provider, mail delivery or deployment credentials. */
export function productAuthFixture(input: {
  req: IncomingMessage;
  res: ServerResponse;
  path: string;
  method: string;
  body: unknown;
  scenario: string;
}): boolean {
  const { req, res, path, method, body, scenario } = input;
  if (
    !path.startsWith('/api/auth/') &&
    path !== '/api/client-policy' &&
    path !== '/api/client-update/android'
  )
    return false;
  const send = (status: number, data: unknown) => {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify(status < 400 ? { success: true, data } : { success: false, error: data })
    );
  };
  if (path === '/api/client-update/android') {
    if (scenario === 'android-update-error') {
      send(500, { code: 'INTERNAL_ERROR', message: '预览模拟更新清单读取失败' });
      return true;
    }
    const sha256 = 'c'.repeat(64);
    if (scenario === 'android-shell-required') {
      const payload: AndroidClientUpdateResponse = {
        schema_version: 1,
        enabled: true,
        ota: null,
        shell: {
          latest_version: '2.1.0',
          min_supported_version: '2.0.0',
          sha256,
          size_bytes: 7_200_000,
          urls: ['https://dl.themijing.com/android/apk/prod/mijing-2.1.0.apk'],
          release_notes: '请升级至最新版客户端以继续使用。',
        },
      };
      send(200, payload);
      return true;
    }
    if (scenario === 'android-shell-optional') {
      const payload: AndroidClientUpdateResponse = {
        schema_version: 1,
        enabled: true,
        ota: null,
        shell: {
          latest_version: '1.2.0',
          min_supported_version: '1.0.0',
          sha256,
          size_bytes: 7_100_000,
          urls: ['https://dl.themijing.com/android/apk/prod/mijing-1.2.0.apk'],
          release_notes: '优化启动速度与离线提示体验。',
        },
      };
      send(200, payload);
      return true;
    }
    const disabled: AndroidClientUpdateResponse = {
      schema_version: 1,
      enabled: false,
      ota: null,
      shell: null,
    };
    send(200, disabled);
    return true;
  }
  if (path === '/api/client-policy') {
    const querySurface = new URL(req.url ?? path, 'http://127.0.0.1').searchParams.get('surface');
    const surface = parseClientSurface(querySurface) ?? 'web';
    const isStandalone = surface === 'web' || surface === 'android';
    const isCustomPolicy = scenario === 'web-policy-custom';
    const telegramLoginEnabled =
      surface === 'telegram' || (surface === 'android' && scenario === 'android-telegram-handoff');
    send(200, {
      schema_version: 3,
      revision: isCustomPolicy ? 'fixture-custom' : `fixture-${surface}`,
      surface,
      authentication: { email: isStandalone, telegram: telegramLoginEnabled },
      web_checkout: isStandalone,
      telegram_identity_required: ['community', 'invite', 'bot'],
      navigation: isCustomPolicy
        ? {
            tabs: ['chats', 'characters', 'profile'],
            default_tab: 'characters',
            center_tab: 'characters',
          }
        : {
            tabs: ['novels', 'chats', 'characters', 'creation', 'profile'],
            default_tab: 'characters',
            center_tab: 'characters',
          },
      routes: isCustomPolicy
        ? {
            dramas: { access: 'redirect', redirect_to: '/characters' },
            creation: {
              access: 'placeholder',
              reason: '创作空间暂未在当前端开放',
              redirect_to: '/characters',
            },
          }
        : {},
      features: {
        'auth.email': { state: isStandalone ? 'enabled' : 'hidden' },
        'auth.telegram': { state: telegramLoginEnabled ? 'enabled' : 'hidden' },
        'payment.checkout': { state: 'enabled' },
        'profile.account_switch': { state: isStandalone ? 'enabled' : 'hidden' },
        'profile.community': { state: 'enabled' },
        'profile.invite': { state: 'enabled' },
        'novels.entry': { state: isCustomPolicy ? 'hidden' : 'enabled' },
        'drama.entry': { state: isCustomPolicy ? 'hidden' : 'enabled' },
        'chat.continuation_share': { state: 'enabled' },
        'chat.image': { state: 'enabled' },
        'chat.voice': { state: 'hidden' },
        'creation.advanced': { state: 'enabled' },
      },
    });
    return true;
  }
  if (path === '/api/auth/capabilities') {
    send(200, { email: true, telegram: false });
    return true;
  }
  if (path === '/api/auth/session') {
    const second = req.headers.cookie?.includes('preview_account=second');
    const telegramAccount = req.headers.cookie?.includes('preview_account=telegram');
    const loggedIn = req.headers.cookie?.includes('preview_account=');
    const standaloneAuthScenario =
      scenario.startsWith('web-auth') || scenario.startsWith('android-');
    if (standaloneAuthScenario && !loggedIn && isPreviewGuest(req)) send(200, guestSession());
    else if (standaloneAuthScenario && !loggedIn)
      send(401, { code: 'UNAUTHORIZED', message: '请登录' });
    else if (telegramAccount) {
      send(200, {
        userId: '70000000-0000-4000-8000-000000000088',
        method: 'telegram',
        displayName: '预览TG用户',
        expiresAt: null,
        telegramUserId: '88888',
      } satisfies ProductSession);
    } else {
      const tgCookieId = readPreviewTgSession(req);
      const tgInitUser = parseFixtureTelegramUser(req.headers['x-init-data']);
      const tgUserId = !standaloneAuthScenario
        ? tgInitUser
          ? String(tgInitUser.id)
          : (tgCookieId ?? '10001')
        : undefined;
      send(200, {
        userId: second
          ? '70000000-0000-4000-8000-000000000002'
          : tgUserId === '20002'
            ? '70000000-0000-4000-8000-000000000002'
            : '70000000-0000-4000-8000-000000000001',
        method: standaloneAuthScenario ? 'email' : 'telegram',
        displayName: tgInitUser?.firstName ?? '预览用户',
        expiresAt: null,
        ...(tgUserId ? { telegramUserId: tgUserId } : {}),
      } satisfies ProductSession);
    }
    return true;
  }
  if (method === 'POST' && path === '/api/auth/telegram/start') {
    const parsed = TelegramLoginStartSchema.safeParse(body);
    if (!parsed.success) {
      send(400, { code: 'BAD_REQUEST', message: '登录返回地址无效' });
      return true;
    }
    if (parsed.data.mode === 'handoff') {
      previewTelegramHandoff.handoffId = PREVIEW_HANDOFF_ID;
      previewTelegramHandoff.returnTo = parsed.data.returnTo || '/characters';
      previewTelegramHandoff.approved = false;
      res.setHeader(
        'Set-Cookie',
        'preview_oidc_binding=1; Path=/; HttpOnly; SameSite=Lax; Max-Age=300'
      );
      send(200, {
        authorizationUrl: 'https://api.stmini.new.tg/api/auth/telegram/bridge?t=preview-ticket',
        handoffId: PREVIEW_HANDOFF_ID,
      } satisfies TelegramLoginStartData);
      return true;
    }
    send(200, {
      authorizationUrl: 'https://oauth.telegram.org/auth?client_id=123456',
    } satisfies TelegramLoginStartData);
    return true;
  }
  if (method === 'POST' && path === '/api/auth/telegram/preview-approve') {
    previewTelegramHandoff.approved = true;
    send(200, { approved: true });
    return true;
  }
  if (method === 'POST' && path === '/api/auth/telegram/exchange') {
    const parsed = TelegramHandoffExchangeSchema.safeParse(body);
    if (!parsed.success) {
      send(400, { code: 'BAD_REQUEST', message: '登录交接凭据无效' });
      return true;
    }
    if (!req.headers.cookie?.includes('preview_oidc_binding=1')) {
      send(401, {
        code: 'INVALID_OIDC_STATE',
        message: '登录流程已失效，请重新使用 Telegram 登录',
      });
      return true;
    }
    if (
      !previewTelegramHandoff.approved ||
      previewTelegramHandoff.handoffId !== parsed.data.handoffId
    ) {
      send(200, { status: 'pending' } satisfies TelegramHandoffExchangeData);
      return true;
    }
    const returnTo = previewTelegramHandoff.returnTo;
    previewTelegramHandoff.reset();
    res.setHeader('Set-Cookie', [
      'preview_account=telegram; Path=/; HttpOnly; SameSite=Lax',
      CLEAR_OIDC,
      CLEAR_GUEST,
    ]);
    send(200, {
      status: 'completed',
      returnTo,
      session: {
        userId: '70000000-0000-4000-8000-000000000088',
        method: 'telegram',
        displayName: '预览TG用户',
        expiresAt: null,
        telegramUserId: '88888',
      },
    } satisfies TelegramHandoffExchangeData);
    return true;
  }
  if (method === 'POST' && path === '/api/auth/telegram/miniapp-session') {
    const tgUser = parseFixtureTelegramUser(req.headers['x-init-data']);
    if (!tgUser) {
      send(401, { code: 'UNAUTHORIZED', message: 'Unauthorized' });
      return true;
    }
    const existingTgId = readPreviewTgSession(req);
    const tgId = String(tgUser.id);
    const reused = existingTgId === tgId;
    if (!reused) {
      res.setHeader('Set-Cookie', `preview_tg_session=${tgId}; Path=/; HttpOnly; SameSite=Lax`);
    }
    send(200, {
      userId:
        tgId === '20002'
          ? '70000000-0000-4000-8000-000000000002'
          : '70000000-0000-4000-8000-000000000001',
      method: 'telegram',
      displayName: tgUser.firstName,
      expiresAt: reused ? null : new Date(Date.now() + 30 * 24 * 60 * 60 * 1_000).toISOString(),
      telegramUserId: tgId,
    } satisfies ProductSession);
    return true;
  }
  if (method === 'POST' && path === '/api/auth/guest') {
    if (!isPreviewGuest(req))
      res.setHeader('Set-Cookie', 'preview_guest=1; Path=/; HttpOnly; SameSite=Lax');
    send(200, guestSession());
    return true;
  }
  if (method === 'POST' && path === '/api/auth/logout') {
    res.setHeader('Set-Cookie', ['preview_account=; Path=/; Max-Age=0; SameSite=Lax', CLEAR_GUEST]);
    send(200, { confirmed: true });
    return true;
  }
  if (method === 'POST' && path === '/api/auth/email/login') {
    const parsed = EmailCredentialsSchema.safeParse(body);
    if (!parsed.success || parsed.data.password.startsWith('incorrect')) {
      send(401, {
        code: 'INVALID_CREDENTIALS',
        message: '邮箱、密码或验证码不正确，或邮箱尚未验证',
      });
      return true;
    }
    res.setHeader('Set-Cookie', [
      `preview_account=${parsed.data.email.startsWith('second@') ? 'second' : 'first'}; Path=/; HttpOnly; SameSite=Lax`,
      CLEAR_GUEST,
    ]);
    send(200, { confirmed: true });
    return true;
  }
  if (method === 'POST' && path === '/api/auth/email/code') {
    const parsed = EmailCodeRequestSchema.safeParse(body);
    if (!parsed.success) send(400, { code: 'BAD_REQUEST', message: '请输入有效邮箱' });
    else if (parsed.data.email.startsWith('unavailable@'))
      send(503, { code: 'AUTH_EMAIL_UNAVAILABLE', message: '验证码邮件发送失败，请稍后重试' });
    else if (parsed.data.email.startsWith('uncertain@'))
      send(503, {
        code: 'AUTH_EMAIL_UNCONFIRMED',
        message: '验证码发送未成功确认，请等待 60 秒后重试',
      });
    else send(200, { accepted: true, retryAfterSeconds: 60 });
    return true;
  }
  // 验证码登录：123456 是正确的码；second@ 开头的邮箱登录成第二个账号。
  if (method === 'POST' && path === '/api/auth/email/signin') {
    const parsed = EmailSigninSchema.safeParse(body);
    if (!parsed.success || parsed.data.token !== '123456') {
      send(401, { code: 'INVALID_CREDENTIALS', message: '验证码不正确或已过期，请重新输入' });
      return true;
    }
    const second = parsed.data.email.startsWith('second@');
    // 真实后端只有一个会话 Cookie，登录即替换游客身份；这里同样清掉游客标记。
    res.setHeader('Set-Cookie', [
      `preview_account=${second ? 'second' : 'first'}; Path=/; HttpOnly; SameSite=Lax`,
      CLEAR_GUEST,
    ]);
    send(200, {
      userId: second
        ? '70000000-0000-4000-8000-000000000002'
        : '70000000-0000-4000-8000-000000000001',
      method: 'email',
      displayName: '你',
      expiresAt: null,
    } satisfies ProductSession);
    return true;
  }
  if (method === 'POST' && path === '/api/auth/email/password') {
    if (!req.headers.cookie?.includes('preview_account='))
      send(401, { code: 'UNAUTHORIZED', message: '请重新登录' });
    else if (!EmailPasswordSetSchema.safeParse(body).success)
      send(400, { code: 'BAD_REQUEST', message: '密码至少 6 位，要同时有字母和数字' });
    else send(200, { confirmed: true });
    return true;
  }
  send(404, { code: 'NOT_FOUND', message: 'Unknown local authentication fixture' });
  return true;
}
