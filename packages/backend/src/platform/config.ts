import { createDatabaseConfig, resolveDefaultUserAvatarUrl } from '@miniapp/shared';
import dotenv from 'dotenv';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Agent, ProxyAgent, setGlobalDispatcher } from 'undici';
import { loadLogAlertPolicy } from './observability/alert-config.js';

dotenv.config();

// 空字符串也算“已设置”，会挡住 .env；只补本地出站代理，不动其它变量。
if (!process.env.HTTPS_PROXY?.trim() && !process.env.HTTP_PROXY?.trim()) {
  const envPath = resolve(process.cwd(), '.env');
  if (existsSync(envPath)) {
    const parsed = dotenv.parse(readFileSync(envPath));
    if (parsed.HTTPS_PROXY?.trim()) process.env.HTTPS_PROXY = parsed.HTTPS_PROXY.trim();
    if (parsed.HTTP_PROXY?.trim()) process.env.HTTP_PROXY = parsed.HTTP_PROXY.trim();
  }
}

// 本地 HTTPS_PROXY 需在首次 fetch 前挂上；Node 默认不读系统代理。
const outboundHttpsProxy = process.env.HTTPS_PROXY?.trim() || process.env.HTTP_PROXY?.trim() || '';
if (outboundHttpsProxy) {
  setGlobalDispatcher(new ProxyAgent(outboundHttpsProxy));
} else {
  // Node 默认空闲 4s 就断开连接。Supabase REST 和模型平台都在 Cloudflare 后面，
  // 链路变慢时每次重新建连要多付 TCP+TLS 约 3 个往返（12-02 实测 connection_wait P90 0.02→0.45s）。
  // 空闲保活拉长到 30s 后，低谷时段也能复用连接。
  setGlobalDispatcher(new Agent({ keepAliveTimeout: 30_000, keepAliveMaxTimeout: 60_000 }));
}

const nodeEnv = process.env.NODE_ENV || 'development';
const databaseConfig = createDatabaseConfig({
  env: process.env,
  nodeEnv,
  variableNames: [
    'DATABASE_URL',
    'DIRECT_URL',
    'SUPABASE_URL',
    'SUPABASE_SERVICE_ROLE_KEY',
    'SUPABASE_PROJECT_REF',
  ],
});

function engineeringTelemetryEndpoint(): string {
  if (process.env.ENGINEERING_TELEMETRY_ENABLED !== 'true') return '';
  try {
    const endpoint = new URL(process.env.ENGINEERING_OTLP_ENDPOINT || '');
    // HTTP 仅用于同环境私网 Collector；Cloud 凭证只配置在 Collector，不交给 API。
    const privateHttp =
      endpoint.protocol === 'http:' &&
      (endpoint.hostname.endsWith('.railway.internal') ||
        ['localhost', '127.0.0.1', '[::1]', 'alloy'].includes(endpoint.hostname));
    if (
      (endpoint.protocol !== 'https:' && !privateHttp) ||
      endpoint.username ||
      endpoint.password ||
      endpoint.search ||
      endpoint.hash ||
      endpoint.pathname !== '/'
    )
      throw new Error();
    return endpoint.origin;
  } catch {
    throw new Error(
      'ENGINEERING_OTLP_ENDPOINT 必须是私网 Alloy HTTP 或 HTTPS 根地址，不得包含凭证、路径或查询参数'
    );
  }
}

export const config = {
  port: parseInt(process.env.PORT || '3001', 10),
  frontendUrl: process.env.FRONTEND_URL || 'http://localhost:3000',
  frontendAllowedOrigins: (process.env.FRONTEND_ALLOWED_ORIGINS || '')
    .split(',')
    .filter((value) => value.trim()),
  devAuthBypass: process.env.DEV_AUTH_BYPASS === '1',
  adminPlatformUrl: process.env.ADMIN_PLATFORM_URL || 'https://st-admin-platform.vercel.app',
  nodeEnv,
  engineeringTelemetry: {
    enabled: process.env.ENGINEERING_TELEMETRY_ENABLED === 'true',
    endpoint: engineeringTelemetryEndpoint(),
    environment: databaseConfig.target,
    version: process.env.SENTRY_RELEASE || process.env.RAILWAY_GIT_COMMIT_SHA || 'unknown',
  },
  telegramBotToken: process.env.TELEGRAM_BOT_TOKEN || '',
  telegramMiniappShortName: process.env.MINIAPP_SHORT_NAME || 'app',
  telegramWebhookSecret: process.env.TELEGRAM_WEBHOOK_SECRET || '',
  botInternalSecret: process.env.BOT_INTERNAL_SECRET || '',
  telegramCommunityBotToken: process.env.TELEGRAM_COMMUNITY_BOT_TOKEN || '',
  communityBotCheckinSecret: process.env.COMMUNITY_BOT_CHECKIN_SECRET || '',
  // 独立客服服务（linshu368/ST_cs_platform）：Bot 私聊消息转发过去、/api/support/* 代理过去。
  csService: {
    url: (process.env.CS_SERVICE_URL || '').replace(/\/$/, ''),
    secret: process.env.CS_SERVICE_SECRET || '',
  },

  // ── 数据库环境隔离 ────────────────────────────────────────────────────────
  database: {
    environment: databaseConfig.environment,
    projectRef: databaseConfig.projectRef,
    prodProjectRef: databaseConfig.prodProjectRef,
    testProjectRef: databaseConfig.testProjectRef,
    target: databaseConfig.target,
  },

  // ── Supabase ───────────────────────────────────────────────────────────────
  supabase: {
    url: process.env.SUPABASE_URL || '',
    serviceRoleKey: process.env.SUPABASE_SERVICE_ROLE_KEY || '',
    /** 公开桶 character-assets 大厅封面是否下发静态 WebP 缩略图 URL（灰度/回滚开关）。 */
    characterAssetsStaticThumbsEnabled:
      process.env.CHARACTER_ASSETS_STATIC_THUMBS_ENABLED !== '0' &&
      process.env.CHARACTER_ASSETS_STATIC_THUMBS_ENABLED !== 'false',
  },

  /** 平台默认头像。生产须指向生产 Supabase，未配置时回退到测试环境地址。 */
  defaultUserAvatarUrl: resolveDefaultUserAvatarUrl(process.env.DEFAULT_USER_AVATAR_URL),

  chatHistorySyncEnabled: process.env.CHAT_HISTORY_SYNC_ENABLED !== 'false',
  /** 大厅推荐排序分的每日刷新。关掉后读路径退回运营顺序，不影响其它功能 */
  lobbyRankingRefreshEnabled: process.env.LOBBY_RANKING_REFRESH_ENABLED !== 'false',

  // ── DeepSeek 模型（辅助任务共用：语音写稿、对话生图、广场提示词翻译回退） ──
  // 走聊天同一条 OpenRouter，变量同 runtime-config 的 openrouter。不再直连官方：
  // 官方账户要单独充值，2026-12-23 余额用完，生图和语音一起停了。
  deepseek: {
    apiKey: process.env.LLM_API_KEY || process.env.OPENAI_API_KEY || '',
    url: `${(process.env.LLM_UPSTREAM_URL || 'https://openrouter.ai/api/v1').replace(/\/+$/, '')}/chat/completions`,
    model: 'deepseek/deepseek-v4-flash',
  },

  // ── 角色语音 ───────────────────────────────────────────────────────────────
  // 两段式：先用 DeepSeek（config.deepseek）把回复写成台词，再用 MiniMax 合成 mp3。
  // 两段是不同供应商、不同 key，缺任何一把语音功能都不可用。
  voice: {
    /** MiniMax，只用于 TTS 合成 */
    apiKey: process.env.MINIMAX_API_KEY || '',
    ttsUrl: process.env.MINIMAX_TTS_URL || 'https://api.minimaxi.com/v1/t2a_v2',
    /** 单次上游调用的超时。HD 模型合成长文本可以到几十秒 */
    timeoutMs: parseInt(process.env.MINIMAX_TIMEOUT_MS || '120000', 10),
  },

  // 会话长期记忆后台压缩 worker；本地调试可用 STORY_MEMORY_WORKER_ENABLED=false 关闭。
  // 是否生成/注入由运营配置 story_memory_config.enabled 控制。
  storyMemory: {
    workerEnabled: process.env.STORY_MEMORY_WORKER_ENABLED !== 'false',
  },

  // Venice 出站可选代理：仅本地开发填写 VENICE_HTTPS_PROXY；Railway/生产留空直连。
  venice: {
    httpsProxy: process.env.VENICE_HTTPS_PROXY?.trim() || '',
  },

  // 图片广场使用独立 Venice 图片链路；密钥只从服务端环境读取。
  // 分享自动打标复用同一组 VENICE_*，默认模型 deepseek-v4-1-flash（可用 IMAGE_PLAZA_TAGGING_MODEL 覆盖）。
  imagePlaza: {
    apiKey: process.env.VENICE_API_KEY || '',
    baseUrl:
      process.env.VENICE_API_BASE_URL ||
      process.env.VENICE_API_BASE ||
      'https://api.venice.ai/api/v1',
    taggingModel: process.env.IMAGE_PLAZA_TAGGING_MODEL?.trim() || 'deepseek-v4-1-flash',
    timeoutMs: parseInt(process.env.IMAGE_PLAZA_TIMEOUT_MS || '180000', 10),
    workerEnabled: process.env.IMAGE_PLAZA_WORKER_ENABLED !== 'false',
    workerIntervalMs: parseInt(process.env.IMAGE_PLAZA_WORKER_INTERVAL_MS || '3000', 10),
    workerLeaseSeconds: parseInt(process.env.IMAGE_PLAZA_WORKER_LEASE_SECONDS || '240', 10),
    videoWorkerEnabled: process.env.VIDEO_PLAZA_WORKER_ENABLED === 'true',
    videoWorkerIntervalMs: parseInt(process.env.VIDEO_PLAZA_WORKER_INTERVAL_MS || '3000', 10),
    videoWorkerLeaseSeconds: parseInt(process.env.VIDEO_PLAZA_WORKER_LEASE_SECONDS || '180', 10),
    videoPollDeadlineMs: parseInt(process.env.VIDEO_PLAZA_POLL_DEADLINE_MS || '1800000', 10),
    ffmpegPath: process.env.FFMPEG_PATH || 'ffmpeg',
    ffprobePath: process.env.FFPROBE_PATH || 'ffprobe',
  },

  // ── MiniApp 支付 ───────────────────────────────────────────────────────────
  payment: {
    trustRailwayEdge: Boolean(process.env.RAILWAY_ENVIRONMENT_NAME),
    enabled: process.env.PAYMENT_ENABLED === 'true',
    returnUrl: process.env.PAYMENT_RETURN_URL || '',
    notifyUrl: process.env.PAYMENT_NOTIFY_URL || '',
    epay: {
      baseUrl: process.env.TTZF_BASE_URL || 'https://ttzf8.com/api',
      appId: process.env.TTZF_APP_ID?.trim() || '',
      appKey: process.env.TTZF_APP_KEY?.trim() || '',
    },
    // 服务端解包第三方香港中转页并通过自有域名桥接，避免跨区网络打不开原站。
    bridge: {
      enabled: process.env.PAYMENT_BRIDGE_ENABLED !== 'false',
      baseUrl: process.env.PAYMENT_BRIDGE_BASE_URL?.trim() || '',
      androidBaseUrl: process.env.ANDROID_PAYMENT_BRIDGE_BASE_URL?.trim() || '',
      secret: process.env.PAYMENT_BRIDGE_SECRET?.trim() || '',
      upstreamHosts: (process.env.PAYMENT_BRIDGE_UPSTREAM_HOSTS || 'payment.kyren.io')
        .split(',')
        .map((host) => host.trim().toLowerCase())
        .filter(Boolean),
    },
  },

  // 独立 Cron 才消费这些参数；不改变用户建单或支付恢复开关。
  paymentProbe: {
    enabled: process.env.PAYMENT_PROBE_ENABLED === 'true',
    channel: process.env.PAYMENT_PROBE_CHANNEL?.trim() || 'alipay',
    preview:
      process.env.SENTRY_ENVIRONMENT === 'preview' ||
      /^(?:pr-|preview(?:-|$))/i.test(process.env.RAILWAY_ENVIRONMENT_NAME || ''),
  },

  // 运营平台 CLI 免密登录白名单（逗号分隔邮箱）。为空时 /api/admin/cli/session 关闭。
  adminCli: {
    allowedEmails: (process.env.ADMIN_CLI_ALLOWED_EMAILS || '')
      .split(',')
      .map((email) => email.trim().toLowerCase())
      .filter(Boolean),
  },

  // 只读查询生产指标（文本对话模型巡检用）。url 是 Prometheus 数据源的查询根地址，不含 /api/v1。
  grafanaMetrics: {
    url: process.env.GRAFANA_METRICS_QUERY_URL?.trim() || '',
    token: process.env.GRAFANA_METRICS_QUERY_TOKEN?.trim() || '',
  },

  // Webhook 是部署 secret；日志规则只读模块文件，原支付 outbox 的 DB 策略仍独立。
  alerting: {
    logs: loadLogAlertPolicy(process.env.LOG_ALERTING_ENABLED),
    // 告警群只接收生产的真实告警：非生产环境即使误配了 webhook 也一律视为未配置，
    // 否则测试库的 outbox 会被 development/preview 的 monitor 投递到同一个群里造成噪音。
    feishuWebhookUrl: nodeEnv === 'production' ? process.env.FEISHU_ALERT_WEBHOOK_URL || '' : '',
    // Sentry → 后端 webhook 的共享密钥；为空时该入口一律 401（安全默认）。
    sentryWebhookSecret: process.env.SENTRY_ALERT_WEBHOOK_SECRET || '',
    // Sentry Internal Integration 的 Client Secret，用于校验 sentry-hook-signature。
    sentryClientSecret: process.env.SENTRY_CLIENT_SECRET || '',
  },
} as const;
