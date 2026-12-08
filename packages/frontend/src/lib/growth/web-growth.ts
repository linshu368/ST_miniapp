import { create } from 'zustand';

/**
 * Web 投流套壳与高频游客实验桥接层（仅在独立 Web 构建 `NEXT_PUBLIC_APP_SURFACE=web` 生效）。
 *
 * - 对接独立部署的 `st-web-growth` 服务（默认生产同父域 `https://go.stmini.new.tg`，可通过
 *   `NEXT_PUBLIC_GROWTH_URL` 覆盖；本地开发未配置时静默关闭，不影响现有开发与测试）。
 * - Telegram MiniApp 宿主调用本模块所有方法均直接 no-op，零网络开销。
 * - 所有网络请求均为 best-effort（带短超时与 keepalive），绝不阻塞主站渲染、浏览、聊天或登录。
 */

export interface WebGuestLoginWallCopy {
  title: string;
  subtitle: string;
  cta_text: string;
  guest_cta_text: string;
}

export interface WebGuestPolicy {
  guest_chat_enabled: boolean;
  guest_chat_turn_limit: number;
  allowed_guest_actions: string[];
  gated_actions: string[];
  login_wall_trigger:
    | 'on_chat_click'
    | 'after_chat_turns'
    | 'on_character_detail'
    | 'soft_banner'
    | 'after_scroll';
  login_wall_copy: WebGuestLoginWallCopy;
  landing_path: string;
  extra: Record<string, unknown>;
}

export interface WebGrowthContext {
  visitor_id: string | null;
  source_id: string | null;
  sub_id: string | null;
  experiments: Record<string, string>;
  policy: WebGuestPolicy;
  loaded: boolean;
}

export const DEFAULT_WEB_GUEST_POLICY: WebGuestPolicy = {
  guest_chat_enabled: true,
  guest_chat_turn_limit: 5,
  allowed_guest_actions: [
    'browse_lobby',
    'view_character_detail',
    'browse_novels',
    'browse_dramas',
    'view_comments',
    'guest_chat',
  ],
  gated_actions: ['favorite', 'like', 'comment', 'create', 'unlock', 'pay'],
  login_wall_trigger: 'after_chat_turns',
  login_wall_copy: {
    title: '已经聊了 5 轮',
    subtitle: '',
    cta_text: '邮箱验证码登录',
    guest_cta_text: '先以游客身份聊聊',
  },
  landing_path: '/characters',
  extra: {},
};

const STORAGE_VID_KEY = 'st_growth_vid';
const STORAGE_SRC_KEY = 'st_growth_src';
const STORAGE_SUB_KEY = 'st_growth_sub';
const LANDING_SENT_KEY = 'st_growth_landing_sent';
const CAMPAIGN_QUERY_KEYS = [
  'ch',
  'sub',
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_content',
] as const;

export const useWebGrowthPolicy = create<WebGrowthContext>(() => ({
  visitor_id: null,
  source_id: null,
  sub_id: null,
  experiments: {},
  policy: DEFAULT_WEB_GUEST_POLICY,
  loaded: false,
}));

function isWebSurface(): boolean {
  return process.env.NEXT_PUBLIC_APP_SURFACE === 'web';
}

/**
 * 解析投流接口基地址：
 * 1. 显式配置了 `NEXT_PUBLIC_GROWTH_URL` 时优先使用 `${origin}/api`；
 * 2. 未配置且运行在 `stmini.new.tg` 主站时，走同源反向代理 `/growth-api`（经 `vercel.web.json`
 *    转发至 `st-web-growth.vercel.app/api/*`，零 CORS 预检、100% 同源一方 Cookie）；
 * 3. 本地 localhost / 单元测试环境未配置时返回 null（静默不发外部请求）。
 */
export function resolveGrowthApiBase(): string | null {
  if (!isWebSurface()) return null;
  const configured = process.env.NEXT_PUBLIC_GROWTH_URL?.trim().replace(/\/+$/, '');
  if (configured) return `${configured}/api`;
  if (typeof window === 'undefined') return null;
  const host = window.location.hostname.toLowerCase();
  if (host === 'stmini.new.tg' || host.endsWith('.stmini.new.tg')) {
    return '/growth-api';
  }
  return null;
}

/** 兼容导出：返回外部显式 origin 或同源代理前缀。 */
export function resolveGrowthOrigin(): string | null {
  return resolveGrowthApiBase();
}

function readCookie(name: string): string | null {
  if (typeof document === 'undefined') return null;
  const prefix = `${name}=`;
  for (const part of document.cookie.split('; ')) {
    if (part.startsWith(prefix)) {
      try {
        return decodeURIComponent(part.slice(prefix.length));
      } catch {
        return part.slice(prefix.length);
      }
    }
  }
  return null;
}

function readStorage(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* ignore */
  }
}

/**
 * 在 Web 根路径重定向之前捕获直投暗参（`?ch=` / `?utm_source=` / `?sub=`）并清洗地址栏。
 * 纯函数友好：返回捕获到的参数，方便单测验证。
 */
export function captureAndCleanCampaignParams(): {
  sourceId: string | null;
  subId: string | null;
} {
  if (typeof window === 'undefined') return { sourceId: null, subId: null };
  const url = new URL(window.location.href);
  const sourceId =
    url.searchParams.get('ch') ||
    url.searchParams.get('source_id') ||
    url.searchParams.get('utm_source') ||
    null;
  const subId = url.searchParams.get('sub') || url.searchParams.get('utm_content') || null;

  let changed = false;
  for (const key of CAMPAIGN_QUERY_KEYS) {
    if (url.searchParams.has(key)) {
      url.searchParams.delete(key);
      changed = true;
    }
  }
  if (changed) {
    try {
      window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
    } catch {
      /* ignore sandbox history restriction */
    }
  }
  if (sourceId && !readStorage(STORAGE_SRC_KEY)) writeStorage(STORAGE_SRC_KEY, sourceId);
  if (subId && !readStorage(STORAGE_SUB_KEY)) writeStorage(STORAGE_SUB_KEY, subId);
  return { sourceId, subId };
}

let initialized = false;

/** 仅用于测试重置模块状态。 */
export function resetWebGrowthForTest(): void {
  initialized = false;
  useWebGrowthPolicy.setState({
    visitor_id: null,
    source_id: null,
    sub_id: null,
    experiments: {},
    policy: DEFAULT_WEB_GUEST_POLICY,
    loaded: false,
  });
}

/**
 * 在 `packages/frontend/src/web/main.tsx` 最顶部调用：
 * 1. 先同步捕获并清洗直投 URL 参数；
 * 2. 异步拉取当前访客的游客实验策略（`GET /api/guest-policy`）；
 * 3. 每个浏览器标签页会话上报一次 `landing_view`。
 */
export function initWebGrowth(): void {
  if (initialized || !isWebSurface() || typeof window === 'undefined') return;
  initialized = true;

  const { sourceId: querySource, subId: querySub } = captureAndCleanCampaignParams();
  const apiBase = resolveGrowthApiBase();
  const localVid = readCookie('st_vid') || readStorage(STORAGE_VID_KEY);
  const localSrc = readCookie('st_src') || readStorage(STORAGE_SRC_KEY) || querySource;
  const localSub = readCookie('st_sub') || readStorage(STORAGE_SUB_KEY) || querySub;

  useWebGrowthPolicy.setState({
    visitor_id: localVid,
    source_id: localSrc,
    sub_id: localSub,
  });

  if (!apiBase) return;

  const qs = new URLSearchParams();
  if (localVid) qs.set('visitor_id', localVid);
  if (querySource) qs.set('ch', querySource);
  if (querySub) qs.set('sub', querySub);

  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 3_000);

  void fetch(`${apiBase}/guest-policy?${qs.toString()}`, {
    method: 'GET',
    credentials: 'include',
    signal: controller.signal,
  })
    .then(async (res) => {
      if (!res.ok) return;
      const json = (await res.json()) as {
        success?: boolean;
        data?: {
          visitor_id: string | null;
          source_id: string | null;
          sub_id: string | null;
          experiments: Record<string, string>;
          policy: WebGuestPolicy;
        };
      };
      if (!json.success || !json.data) return;
      if (json.data.visitor_id) writeStorage(STORAGE_VID_KEY, json.data.visitor_id);
      if (json.data.source_id) writeStorage(STORAGE_SRC_KEY, json.data.source_id);
      if (json.data.sub_id) writeStorage(STORAGE_SUB_KEY, json.data.sub_id);
      useWebGrowthPolicy.setState({
        visitor_id: json.data.visitor_id,
        source_id: json.data.source_id,
        sub_id: json.data.sub_id,
        experiments: json.data.experiments ?? {},
        policy: json.data.policy ?? DEFAULT_WEB_GUEST_POLICY,
        loaded: true,
      });
    })
    .catch(() => {
      /* 投流服务不可达时保持默认策略，不影响主站 */
    })
    .finally(() => {
      window.clearTimeout(timer);
      reportLandingOnce();
    });
}

function reportLandingOnce(): void {
  try {
    if (sessionStorage.getItem(LANDING_SENT_KEY) === '1') return;
    sessionStorage.setItem(LANDING_SENT_KEY, '1');
  } catch {
    /* optional */
  }
  trackWebFunnel('landing_view', {
    page_path: typeof window === 'undefined' ? '/' : window.location.pathname,
  });
}

/** 上报 Web 游客/匿名漏斗事件（异步、keepalive、不抛错）。 */
export function trackWebFunnel(
  eventName: string,
  options: {
    page_path?: string;
    user_id?: string | null;
    properties?: Record<string, unknown>;
  } = {}
): void {
  const apiBase = resolveGrowthApiBase();
  if (!apiBase || typeof window === 'undefined') return;
  const state = useWebGrowthPolicy.getState();
  const payload = JSON.stringify({
    event_name: eventName,
    visitor_id:
      state.visitor_id || readCookie('st_vid') || readStorage(STORAGE_VID_KEY) || undefined,
    user_id: options.user_id ?? null,
    source_id: state.source_id || readCookie('st_src') || readStorage(STORAGE_SRC_KEY) || null,
    sub_id: state.sub_id || readCookie('st_sub') || readStorage(STORAGE_SUB_KEY) || null,
    page_path: options.page_path ?? window.location.pathname,
    experiments: state.experiments,
    properties: options.properties ?? {},
  });

  void fetch(`${apiBase}/funnel/events`, {
    method: 'POST',
    credentials: 'include',
    keepalive: true,
    headers: { 'Content-Type': 'application/json' },
    body: payload,
  }).catch(() => {});
}

/**
 * 在游客建号（`stage: 'guest'`）或邮箱登录/注册（`stage: 'registered'`）后绑定 `st_vid` → `user_id`，
 * 并写入原有 `traffic.user_attributions.source_id`（First-Touch 不覆盖）。
 * 带 600ms 上限与 keepalive，保证不拖慢登录跳转。
 */
export async function bindWebUserAttribution(
  userId: string,
  stage: 'guest' | 'registered'
): Promise<void> {
  const apiBase = resolveGrowthApiBase();
  if (!apiBase || !userId || typeof window === 'undefined') return;
  const state = useWebGrowthPolicy.getState();

  const request = fetch(`${apiBase}/attribution/bind`, {
    method: 'POST',
    credentials: 'include',
    keepalive: true,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      user_id: userId,
      visitor_id:
        state.visitor_id || readCookie('st_vid') || readStorage(STORAGE_VID_KEY) || undefined,
      source_id: state.source_id || readCookie('st_src') || readStorage(STORAGE_SRC_KEY) || null,
      sub_id: state.sub_id || readCookie('st_sub') || readStorage(STORAGE_SUB_KEY) || null,
      stage,
      experiments: state.experiments,
    }),
  }).catch(() => {});

  await Promise.race([request, new Promise<void>((resolve) => window.setTimeout(resolve, 600))]);
}

/**
 * 结合后端游客轮数上限与当前游客实验策略，算出前端生效上限：
 * - 若实验关闭游客试聊，返回 0；
 * - 否则取 `min(服务端上限, 实验轮数上限)`（防止超过后端硬限制，同时支持 3 轮 vs 5 轮等收敛测试）。
 */
export function getEffectiveGuestTurnLimit(serverLimit: number): number {
  if (!isWebSurface()) return serverLimit;
  const policy = useWebGrowthPolicy.getState().policy;
  if (!policy.guest_chat_enabled) return 0;
  return Math.max(0, Math.min(serverLimit, policy.guest_chat_turn_limit));
}
