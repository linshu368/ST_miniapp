/**
 * Railway Infrastructure as Code — ST_miniAPP 生产拓扑（方案 Y）
 * ============================================================================
 * 为什么是 `.railway/railway.ts` 而不是 `railway.json`：
 *   Railway 的 `railway.json` / `railway.toml` 是「单服务部署配置」，只能写 build /
 *   deploy 两段（healthcheckPath、startCommand、restartPolicyType 等），**无法**描述
 *   多服务、镜像来源（image source）或 volume 挂载。多服务 + 镜像源 + 卷的「配置进仓库」
 *   官方支持的方式是 Infrastructure as Code（`.railway/railway.ts`，导出 defineRailway）。
 *   见 docs：https://docs.railway.com/infrastructure-as-code/reference
 *   因此本批按「Railway 配置进仓库」的决议，落到 IaC 文件而非 railway.json。
 *
 * 方案 Y 拓扑（网关收敛后）：对外域名绑 Vercel（前端在边缘，不在 Railway）。
 * ST 退场后 nginx 已无分发对象，st-bundle 整包退场；Railway 运行 backend API、
 * 常驻支付对账/告警 Worker、支付过期/可用性探测 Cron，以及 VIP 到期提醒 Cron。
 * 这些服务都跟随
 * 同一 GitHub 分支自动部署：
 *
 *   浏览器 ──▶ Vercel (页面) ──▶ stminiapp (backend, 对外域名) ──▶ Supabase / OpenRouter
 *                                      ▲
 *   常驻 Worker ──▶ stminiapp-payment-reconcile-cron（进程内每 30 秒查一轮）
 *   Railway Cron ──▶ stminiapp-payment-cron（每 5 分钟运行一次后退出）
 *   Railway Cron ──▶ stminiapp-payment-availability-probe（每 30 分钟，默认关闭）
 *   Railway Cron ──▶ stminiapp-vip-reminder-cron（每小时运行一次后退出）
 *
 * 前端通过 build 期固化的 NEXT_PUBLIC_API_URL 直连 backend 的 Railway 公网域名，
 * 没有中间反代；跨域由 backend 的 FRONTEND_URL（CORS allow-origin）放行。
 *
 * ⚠️ backend 服务在 Railway 控制台实际命名为 `stminiapp`（内网域名
 *    stminiapp.railway.internal，监听 8080）。服务名仅决定内网 DNS，不与任何应用
 *    代码耦合（代码只通过 env 读取地址/端口）。本文件已与该实际命名/端口对齐。
 *    收敛后它是**唯一对外服务**，需在 Settings → Networking 绑好域名。
 *
 * ⚠️ 本文件**不创建项目**，只描述 desired state。首次需在 Railway 控制台建好 project +
 *    该服务（名字必须与下方 service() 第一个参数逐字一致），再 `railway config plan` /
 *    `railway config apply`。密钥类变量在控制台/IaC secret 注入，**不写进本文件**。
 *    完整变量见 ops/env/backend.env.production.example。
 *
 * ⚠️ backend 服务在 development / production 两个环境同名 `stminiapp`。原先 dev/prod
 *    需加 `-pro` 后缀区分的 `nginx` / `st-bundle` 已退场，命名差异问题随之消失。
 *    Railway 控制台里遗留的 nginx-pro / st-bundle-pro / st-data-pro 需手动删除，
 *    见 ops/railway/README.md「网关收敛的手动收尾」。
 *
 * ============================================================================
 */
import { defineRailway, fn, github, preserve, project, service } from 'railway/iac';

const REPOSITORY = process.env.RAILWAY_GITHUB_REPO ?? 'linshu368/ST_miniapp';
const COMMON_API_VARIABLES = [
  'ADMIN_CLI_ALLOWED_EMAILS',
  'ADMIN_PLATFORM_URL',
  'BATCH_LAB_ENABLED',
  'BATCH_LAB_MODEL_KEY',
  'BATCH_LAB_SAMPLE_SOURCE_ENV',
  'BATCH_LAB_SOURCE_DATABASE_URL',
  'BATCH_LAB_URL',
  'BOT_INTERNAL_SECRET',
  'DATABASE_ENV',
  'DATABASE_URL',
  'DEEPSEEK_API_KEY',
  'DEFAULT_LLM_MODEL',
  'DIRECT_URL',
  'ENGINEERING_TELEMETRY_ENABLED',
  'ENGINEERING_OTLP_ENDPOINT',
  'FRONTEND_URL',
  'LLM_API_KEY',
  'LLM_PROXY_TOKEN_SECRET',
  'MINIMAX_API_KEY',
  'NODE_ENV',
  'OPENAI_API_KEY',
  'OPENAI_API_BASE_URL',
  'OPENAI_MODEL',
  'PAYMENT_ENABLED',
  'PAYMENT_RETURN_URL',
  'PAYMENT_NOTIFY_URL',
  'PROD_SUPABASE_PROJECT_REF',
  // Mirror Resend configuration for deployment operations; delivery is configured in Supabase Auth.
  'RESEND_API_KEY',
  'RESEND_FROM_EMAIL',
  'RESEND_SENDER_NAME',
  'SENTRY_DSN',
  'SENTRY_ENVIRONMENT',
  'ST_BASE_URL',
  'ST_PROVISION_URL',
  'ST_USER_PASSWORD_SECRET',
  'SURPLUS_API_BASE_URL',
  'SURPLUS_API_KEY',
  'TELEGRAM_BOT_TOKEN',
  'TELEGRAM_COMMUNITY_BOT_TOKEN',
  'TELEGRAM_WEBHOOK_SECRET',
  // Provider variables are preserved on the API service and explicitly referenced by the monitor.
  'VENICE_API_BASE_URL',
  'VENICE_API_KEY',
  'PACKY_API_KEY',
  'PACKY_API_BASE_URL',
  'PACKY_API_SECRET_BASE',
  'PACKY_API_SECRET_KEY',
  'PACKY_API_SECRET_USERT_ID',
  'ONEXM_API_KEY',
  'ONEXM_API_BASE_URL',
  'ONEXM_API_SECRET_BASE',
  'ONEXM_API_SECRET_KEY',
  'ONEXM_API_SECRET_USERT_ID',
  'TTZF_APP_ID',
  'TTZF_APP_KEY',
  'TTZF_BASE_URL',
  'WEB_EMAIL_AUTH_ENABLED',
  'WEB_AUTH_ORIGINS',
  'WEB_ORIGIN',
  'WEB_TELEGRAM_AUTH_ENABLED',
  'WEB_TELEGRAM_CLIENT_ID',
  'WEB_TELEGRAM_CLIENT_SECRET',
  'WEB_TELEGRAM_CALLBACK_URL',
  'WEB_AUTH_STATE_KEY',
  'WEB_PAYMENT_ENABLED',
  'WEB_PAYMENT_RETURN_URL',
  'PAYMENT_BRIDGE_ENABLED',
  'PAYMENT_BRIDGE_BASE_URL',
  'PAYMENT_BRIDGE_SECRET',
  'PAYMENT_BRIDGE_UPSTREAM_HOSTS',
  'ANDROID_PAYMENT_ENABLED',
  'ANDROID_PAYMENT_RETURN_URL',
  'ANDROID_PAYMENT_BRIDGE_BASE_URL',
  'ANDROID_APP_LINKS_SHA256_CERT_FINGERPRINTS',
  'ANDROID_OTA_PUBLISH_SECRET',
] as const;
const DEVELOPMENT_API_VARIABLES = [
  'DEV_AUTH_BYPASS',
  'MOCK_AUTH',
  'TEST_DATABASE_URL',
  'TEST_DIRECT_URL',
  'TEST_SUPABASE_PROJECT_REF',
  'TEST_SUPABASE_SERVICE_ROLE_KEY',
  'TEST_SUPABASE_URL',
] as const;
const PRODUCTION_API_VARIABLES = [
  'CS_SERVICE_SECRET',
  'CS_SERVICE_URL',
  'DEFAULT_USER_AVATAR_URL',
  'LLM_DEFAULT_MODEL',
  'LLM_UPSTREAM_URL',
  'MINIAPP_SHORT_NAME',
  'PORT',
  'PROD_DATABASE_URL',
  'PROD_DIRECT_URL',
  'PROD_SUPABASE_SERVICE_ROLE_KEY',
  'PROD_SUPABASE_URL',
  'SUPABASE_SERVICE_ROLE_KEY',
  'SUPABASE_URL',
] as const;

export default defineRailway((ctx) => {
  // Railway CLI 5.43 的内置 TypeScript runner 尚未稳定传入 ctx.environment；
  // production plan/apply 必须显式设置 RAILWAY_CONFIG_ENV=production，避免误按 dev 渲染。
  const targetEnvironment =
    process.env.RAILWAY_CONFIG_ENV ?? ctx.environment ?? ctx.environmentName ?? 'development';
  const production = targetEnvironment === 'production';
  const branch = production ? 'main' : 'dev';

  // ── backend（Railway 服务名：stminiapp）：Fastify 平台 API，唯一对外服务 ───────
  // preserve() 只声明现有变量归 IaC 管理但不读取/覆盖其值；新增变量时须同步补入清单，
  // 否则 plan 会显示删除。域名、region 和 deploy 默认值保持由 Railway 控制台管理。
  const apiVariableNames = [
    ...COMMON_API_VARIABLES,
    ...(production ? PRODUCTION_API_VARIABLES : DEVELOPMENT_API_VARIABLES),
  ];
  const stminiapp = service('stminiapp', {
    source: github(REPOSITORY, { branch, checkSuites: false }),
    build: {
      builder: 'DOCKERFILE',
      buildCommand: 'pnpm install',
      buildEnvironment: 'V3',
      dockerfilePath: '/ops/docker/Dockerfile.backend',
    },
    // 排空期上限：后端单轮生成最长 110s，加收尾落库余量，并覆盖 120s 的过期回收窗口；
    // 旧容器一旦跑完当前请求就会退出，不会每次都等满。
    deploy: {
      drainingSeconds: 130,
    },
    env: Object.fromEntries(apiVariableNames.map((name) => [name, preserve()])),
  });

  // ── 支付对账：独立服务，禁止把 schedule 配到 HTTP API 服务 ────────────────
  // 快速查单必须常驻：Railway cron 最短间隔是 5 分钟（平台硬限制，填 * * * * *
  // 会被拒绝），60～90 秒目标只能靠进程内循环。过期兜底仍用 5 分钟 cron。
  // 两者都不提供公网入口。
  const paymentCronEnv = {
    NODE_ENV: stminiapp.env.NODE_ENV,
    DATABASE_ENV: stminiapp.env.DATABASE_ENV,
    DATABASE_URL: stminiapp.env.DATABASE_URL,
    DIRECT_URL: stminiapp.env.DIRECT_URL,
    PROD_SUPABASE_PROJECT_REF: stminiapp.env.PROD_SUPABASE_PROJECT_REF,
    ...(production
      ? {
          PROD_DATABASE_URL: stminiapp.env.PROD_DATABASE_URL,
          PROD_DIRECT_URL: stminiapp.env.PROD_DIRECT_URL,
          PROD_SUPABASE_URL: stminiapp.env.PROD_SUPABASE_URL,
          PROD_SUPABASE_SERVICE_ROLE_KEY: stminiapp.env.PROD_SUPABASE_SERVICE_ROLE_KEY,
        }
      : {
          TEST_DATABASE_URL: stminiapp.env.TEST_DATABASE_URL,
          TEST_DIRECT_URL: stminiapp.env.TEST_DIRECT_URL,
          TEST_SUPABASE_URL: stminiapp.env.TEST_SUPABASE_URL,
          TEST_SUPABASE_SERVICE_ROLE_KEY: stminiapp.env.TEST_SUPABASE_SERVICE_ROLE_KEY,
          TEST_SUPABASE_PROJECT_REF: stminiapp.env.TEST_SUPABASE_PROJECT_REF,
        }),
    PAYMENT_ENABLED: stminiapp.env.PAYMENT_ENABLED,
    PAYMENT_RETURN_URL: stminiapp.env.PAYMENT_RETURN_URL,
    // 同环境的通知与查单使用同一应用凭据；关闭新建单后仍保留在途订单恢复。
    TTZF_APP_ID: stminiapp.env.TTZF_APP_ID,
    TTZF_APP_KEY: stminiapp.env.TTZF_APP_KEY,
    TTZF_BASE_URL: stminiapp.env.TTZF_BASE_URL,
  };

  const paymentAlertMonitorEnv = {
    ...paymentCronEnv,
    VENICE_API_BASE_URL: stminiapp.env.VENICE_API_BASE_URL,
    VENICE_API_KEY: stminiapp.env.VENICE_API_KEY,
    SURPLUS_API_BASE_URL: stminiapp.env.SURPLUS_API_BASE_URL,
    SURPLUS_API_KEY: stminiapp.env.SURPLUS_API_KEY,
    PACKY_API_SECRET_BASE: stminiapp.env.PACKY_API_SECRET_BASE,
    PACKY_API_SECRET_KEY: stminiapp.env.PACKY_API_SECRET_KEY,
    PACKY_API_SECRET_USERT_ID: stminiapp.env.PACKY_API_SECRET_USERT_ID,
    ONEXM_API_SECRET_BASE: stminiapp.env.ONEXM_API_SECRET_BASE,
    ONEXM_API_SECRET_KEY: stminiapp.env.ONEXM_API_SECRET_KEY,
    ONEXM_API_SECRET_USERT_ID: stminiapp.env.ONEXM_API_SECRET_USERT_ID,
    // 只有这个服务查 Grafana，直接配在它上面，不经 stminiapp 引用
    GRAFANA_METRICS_QUERY_URL: preserve(),
    GRAFANA_METRICS_QUERY_TOKEN: preserve(),
  };

  const paymentReconcileWorker = service('stminiapp-payment-reconcile-cron', {
    source: github(REPOSITORY, { branch }),
    build: {
      builder: 'DOCKERFILE',
      buildCommand: 'pnpm install',
      buildEnvironment: 'V3',
      dockerfilePath: '/ops/docker/Dockerfile.backend',
    },
    // The Docker runtime no longer installs tsx globally; keep this service override aligned with CMD.
    start: './node_modules/.bin/tsx src/scripts/reconcile-payment-orders.ts',
    deploy: {
      restartPolicyType: 'ALWAYS',
    },
    env: paymentCronEnv,
  });

  // P0 rules require a minute-level, always-on process; Railway Cron cannot provide that cadence.
  // This only declares desired state. Deployment and notification enablement remain release-gated.
  const paymentAlertMonitorWorker = service('stminiapp-payment-alert-monitor', {
    source: github(REPOSITORY, { branch }),
    build: {
      builder: 'DOCKERFILE',
      buildCommand: 'pnpm install',
      buildEnvironment: 'V3',
      dockerfilePath: '/ops/docker/Dockerfile.backend',
    },
    start: './node_modules/.bin/tsx src/scripts/payment-alert-monitor.ts',
    deploy: { restartPolicyType: 'ALWAYS' },
    env: paymentAlertMonitorEnv,
  });

  const paymentCron = fn('stminiapp-payment-cron', {
    source: github(REPOSITORY, { branch }),
    build: {
      builder: 'DOCKERFILE',
      buildCommand: 'pnpm install',
      buildEnvironment: 'V3',
      dockerfilePath: '/ops/docker/Dockerfile.backend',
    },
    // Keep one-shot cron overrides aligned with the image CMD: tsx is package-local, not global.
    start: './node_modules/.bin/tsx src/scripts/expire-payment-orders.ts',
    deploy: {
      cronSchedule: '*/5 * * * *',
      restartPolicyType: 'NEVER',
    },
    env: paymentCronEnv,
  });

  // One unpaid CNY 1 create request per run; keep it separate from user reconciliation
  // and shared alert delivery. Missing probe variables keep this service disabled.
  const paymentAvailabilityProbe = fn('stminiapp-payment-availability-probe', {
    source: github(REPOSITORY, { branch }),
    build: {
      builder: 'DOCKERFILE',
      buildCommand: 'pnpm install',
      buildEnvironment: 'V3',
      dockerfilePath: '/ops/docker/Dockerfile.backend',
    },
    start: './node_modules/.bin/tsx src/scripts/payment-availability-probe.ts',
    deploy: {
      cronSchedule: '*/30 * * * *',
      restartPolicyType: 'NEVER',
    },
    env: {
      ...paymentCronEnv,
      PAYMENT_NOTIFY_URL: stminiapp.env.PAYMENT_NOTIFY_URL,
      PAYMENT_PROBE_ENABLED: preserve(),
      PAYMENT_PROBE_CHANNEL: preserve(),
      SENTRY_DSN: stminiapp.env.SENTRY_DSN,
      SENTRY_ENVIRONMENT: stminiapp.env.SENTRY_ENVIRONMENT,
      ENGINEERING_TELEMETRY_ENABLED: stminiapp.env.ENGINEERING_TELEMETRY_ENABLED,
      ENGINEERING_OTLP_ENDPOINT: stminiapp.env.ENGINEERING_OTLP_ENDPOINT,
    },
  });

  // 两个环境都声明 Cron，但真实写入仍要各环境的 vip_reminders_enabled 显式为 true；
  // 本文件只创建调度器，不打开业务开关。
  // PR 临时环境会复制 development，但 workflow 会立刻删除该 Cron，避免多个调度器
  // 同时扫描同一个 TEST 库。
  // 每小时一次是因为漏掉上海日历日就无法补发该窗口，幂等键让重复跑是安全的。
  const vipReminderCron = fn('stminiapp-vip-reminder-cron', {
    source: github(REPOSITORY, { branch }),
    build: {
      builder: 'DOCKERFILE',
      buildCommand: 'pnpm install',
      buildEnvironment: 'V3',
      dockerfilePath: '/ops/docker/Dockerfile.backend',
    },
    // The Docker runtime does not install tsx globally; use the package-local binary.
    start: './node_modules/.bin/tsx src/scripts/send-vip-expiry-reminders.ts --write',
    deploy: {
      cronSchedule: '20 * * * *',
      restartPolicyType: 'NEVER',
    },
    env: {
      NODE_ENV: stminiapp.env.NODE_ENV,
      DATABASE_ENV: stminiapp.env.DATABASE_ENV,
      DATABASE_URL: stminiapp.env.DATABASE_URL,
      DIRECT_URL: stminiapp.env.DIRECT_URL,
      PROD_SUPABASE_PROJECT_REF: stminiapp.env.PROD_SUPABASE_PROJECT_REF,
      ...(production
        ? {
            PROD_DATABASE_URL: stminiapp.env.PROD_DATABASE_URL,
            PROD_DIRECT_URL: stminiapp.env.PROD_DIRECT_URL,
            PROD_SUPABASE_URL: stminiapp.env.PROD_SUPABASE_URL,
            PROD_SUPABASE_SERVICE_ROLE_KEY: stminiapp.env.PROD_SUPABASE_SERVICE_ROLE_KEY,
          }
        : {
            TEST_DATABASE_URL: stminiapp.env.TEST_DATABASE_URL,
            TEST_DIRECT_URL: stminiapp.env.TEST_DIRECT_URL,
            TEST_SUPABASE_URL: stminiapp.env.TEST_SUPABASE_URL,
            TEST_SUPABASE_SERVICE_ROLE_KEY: stminiapp.env.TEST_SUPABASE_SERVICE_ROLE_KEY,
            TEST_SUPABASE_PROJECT_REF: stminiapp.env.TEST_SUPABASE_PROJECT_REF,
          }),
    },
  });

  const resources = [
    stminiapp,
    paymentReconcileWorker,
    paymentAlertMonitorWorker,
    paymentCron,
    ...(['development', 'production'].includes(targetEnvironment)
      ? [paymentAvailabilityProbe]
      : []),
    vipReminderCron,
  ];

  return project('st-miniapp', {
    resources,
  });
});
